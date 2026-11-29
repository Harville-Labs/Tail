import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IntegrationId } from '@tail/domain';
import { createAuth } from '../../auth.ts';
import { filesystemBlobStore } from '../../blobs/index.ts';
import { loadConfig } from '../../config.ts';
import { createSecretBox } from '../../crypto.ts';
import { connect } from '../../db/client.ts';
import { emptyDatabase } from '../../db/empty.ts';
import { migrateDatabase } from '../../db/migrate.ts';
import { user } from '../../db/schema/index.ts';
import { startJobs } from '../../jobs/index.ts';
import { providerRegistry } from '../../providers/registry.ts';
import { createServices } from '../../services/index.ts';
import { providerDeps } from '../../test-providers.ts';
import { createSync } from '../index.ts';
import { chaosProvider } from './chaos-provider.ts';
import { divergence } from './converged.ts';
import { seededRandom } from './rng.ts';
import { deliverWebhooks, playSteps, type World } from './scenario.ts';
import { harnessWorker, restartableJobs } from './worker.ts';

export type ScenarioReport = {
  seed: number;
  problems: string[];
  log: string[];
  providerCalls: number;
};

export type ScenarioOptions = { steps?: number; quiesceRounds?: number };

/**
 * The fault-injection convergence harness. Each seed plays a random sequence of edits on both
 * sides while the provider goes down, fails, rate-limits, webhooks drop, duplicate, and reorder,
 * and the worker dies mid-job. Then faults heal, the poll runs, and both sides must agree.
 */
export async function openHarness(databaseUrl: string) {
  const handle = connect(databaseUrl, { max: 6 });
  await migrateDatabase(handle.db);
  const db = handle.db;
  const queue = restartableJobs(
    databaseUrl,
    await startJobs({ databaseUrl, role: 'web', fastRetries: true }),
  );
  const secrets = createSecretBox(Buffer.alloc(32, 7));
  const config = loadConfig({});
  const auth = createAuth({ config, db });
  const blobs = filesystemBlobStore(await mkdtemp(join(tmpdir(), 'tail-chaos-blobs-')));
  const services = createServices({
    db,
    jobs: queue.jobs,
    secrets,
    auth,
    config,
    blobs,
    ...providerDeps(db, secrets),
  });

  async function run(seed: number, options: ScenarioOptions = {}): Promise<ScenarioReport> {
    await emptyDatabase(db);
    await queue.jobs.boss.deleteAllJobs();
    const random = seededRandom(seed);
    const log: string[] = [];
    const chaos = chaosProvider(random);
    const [row] = await db
      .insert(user)
      .values({ name: 'Owner', email: `owner-${seed}@example.test` })
      .returning({ id: user.id });
    if (!row) throw new Error('Inserting the harness user returned no row.');
    const owner = {
      kind: 'user',
      userId: row.id,
      instanceRole: 'user',
      via: 'web',
      scopes: ['read', 'write'],
    } as const;
    const project = await services.projects.create(owner, { key: 'CHAOS', name: 'Chaos' });
    const importScope = random.pick(['open', 'all'] as const);
    log.push(`import scope ${importScope}`);
    const { integration, webhookSecret } = await services.integrations.create(owner, project.id, {
      provider: 'gitlab',
      repo: 'acme/app',
      token: 'chaos-token',
      pushNewIssues: true,
      importScope,
    });
    const sync = createSync({
      db,
      jobs: queue.jobs,
      services,
      secrets,
      providers: providerRegistry({ gitlab: chaos.provider }),
      config,
      recheckLinksAfterMs: 0,
    });
    const worker = harnessWorker({ sync, queue, random, log: (line) => log.push(line) });
    const world: World = {
      db,
      services,
      sync,
      chaos,
      random,
      owner,
      projectId: project.id,
      integrationId: integration.id,
      webhookSecret,
      tailDown: { value: false },
      names: { value: 0 },
      log: (line) => log.push(line),
      work: (limit) => worker.run(limit),
      enqueuePoll: async () => {
        await queue.jobs.enqueue('sync.poll', { integrationId: integration.id as IntegrationId });
      },
    };

    await playSteps(world, options.steps ?? 40);

    log.push('-- faults heal, Tail comes back, the poll takes over');
    chaos.heal();
    world.tailDown.value = false;
    await deliverWebhooks(world);
    const check = () =>
      divergence({
        db,
        services,
        owner,
        projectId: project.id,
        integrationId: integration.id,
        fake: chaos.fake,
        importRule: { scope: importScope, since: null },
      });
    let problems: string[] = [];
    for (let round = 0; round < (options.quiesceRounds ?? 4); round++) {
      await worker.drain();
      await world.enqueuePoll();
      await worker.drain();
      await deliverWebhooks(world);
      await worker.drain();
      problems = await check();
      if (problems.length === 0) break;
    }
    return { seed, problems, log, providerCalls: chaos.calls.total };
  }

  return {
    run,
    async close() {
      await queue.jobs.boss.stop({ graceful: false, close: true });
      await handle.close();
    },
  };
}

export type Harness = Awaited<ReturnType<typeof openHarness>>;

export function describeFailure(report: ScenarioReport): string {
  return [
    `Sync did not converge for seed ${report.seed}. Replay it with:`,
    `  bun packages/server/src/sync/chaos/run.ts --seed ${report.seed} --verbose`,
    ...report.problems.map((problem) => `  - ${problem}`),
  ].join('\n');
}

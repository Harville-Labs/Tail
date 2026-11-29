import { DEFAULT_STATUSES, type IssueId, type ProjectId, type UserActor } from '@tail/domain';
import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { issues } from '../../db/schema/index.ts';
import type { Services } from '../../services/index.ts';
import type { Sync } from '../index.ts';
import type { ChaosProvider } from './chaos-provider.ts';
import type { Random } from './rng.ts';

export type World = {
  db: Database;
  services: Services;
  sync: Sync;
  chaos: ChaosProvider;
  random: Random;
  owner: UserActor;
  projectId: ProjectId;
  integrationId: string;
  webhookSecret: string;
  /** Whether Tail's web app is down, so webhook deliveries never arrive. */
  tailDown: { value: boolean };
  names: { value: number };
  log: (line: string) => void;
  work: (limit: number) => Promise<number>;
  enqueuePoll: () => Promise<void>;
};

const LABELS = ['bug', 'ui', 'docs', 'p1'];
const fresh = (world: World, prefix: string) => `${prefix}-${++world.names.value}`;

async function tailIssueIds(world: World): Promise<IssueId[]> {
  const rows = await world.db
    .select({ id: issues.id })
    .from(issues)
    .where(eq(issues.projectId, world.projectId));
  return rows.map((row) => row.id);
}

function someLabels(random: Random): string[] {
  return LABELS.filter(() => random.chance(0.3));
}

/** Delivers queued webhooks: some dropped, some sent twice, in shuffled order. */
async function deliverWebhooks(world: World) {
  const { chaos, random } = world;
  const pending = chaos.webhooks.splice(0);
  const sent = random.shuffle(
    pending.flatMap((hook) => (random.chance(0.15) ? [hook, hook] : [hook])),
  );
  let delivered = 0;
  for (const hook of sent) {
    if (world.tailDown.value || random.chance(0.2)) continue;
    await world.sync.receiveWebhook({
      provider: 'gitlab',
      integrationId: world.integrationId,
      request: {
        headers: new Headers({ 'x-signature': world.webhookSecret }),
        rawBody: JSON.stringify(hook),
      },
    });
    delivered += 1;
  }
  world.log(`webhooks: ${delivered} of ${pending.length} delivered`);
}

type Step = { weight: number; run: (world: World) => Promise<void> };

const STEPS: Record<string, Step> = {
  tailCreate: {
    weight: 3,
    async run(world) {
      const title = fresh(world, 'tail');
      await world.services.issues.create(world.owner, world.projectId, {
        title,
        body: 'from Tail',
      });
      world.log(`Tail creates "${title}"`);
    },
  },
  tailEdit: {
    weight: 4,
    async run(world) {
      const ids = await tailIssueIds(world);
      if (ids.length === 0) return;
      const id = world.random.pick(ids);
      const issue = await world.services.issues.get(world.owner, id);
      const field = world.random.pick(['title', 'body', 'status', 'labels'] as const);
      const labels = await world.services.labels.ensure(
        world.owner,
        world.projectId,
        someLabels(world.random),
      );
      await world.services.issues.update(world.owner, id, {
        version: issue.version,
        ...(field === 'title' && { title: fresh(world, 'tail-title') }),
        ...(field === 'body' && { body: fresh(world, 'tail-body') }),
        ...(field === 'status' && { status: world.random.pick(DEFAULT_STATUSES).name }),
        ...(field === 'labels' && { labelIds: labels.map((label) => label.id) }),
      });
      world.log(`Tail edits ${field} of #${issue.number}`);
    },
  },
  tailComment: {
    weight: 3,
    async run(world) {
      const ids = await tailIssueIds(world);
      if (ids.length === 0) return;
      const body = fresh(world, 'tail-comment');
      await world.services.comments.create(world.owner, world.random.pick(ids), { body });
      world.log(`Tail comments "${body}"`);
    },
  },
  remoteOpen: {
    weight: 3,
    async run(world) {
      const title = fresh(world, 'remote');
      const issue = world.chaos.fake.open({
        title,
        body: 'from the provider',
        labels: someLabels(world.random),
      });
      world.chaos.webhooks.push({ issue: issue.externalId });
      world.log(`provider opens #${issue.externalId} "${title}"`);
    },
  },
  remoteBurst: {
    weight: 1,
    async run(world) {
      const count = world.random.int(4, 12);
      for (let i = 0; i < count; i++) {
        const issue = world.chaos.fake.open({ title: fresh(world, 'burst') });
        world.chaos.webhooks.push({ issue: issue.externalId });
      }
      world.log(`provider opens ${count} issues at once`);
    },
  },
  remoteDelete: {
    weight: 1,
    async run(world) {
      const all = [...world.chaos.fake.issues.keys()];
      if (all.length === 0 || !world.random.chance(0.5)) return;
      const id = world.random.pick(all);
      world.chaos.fake.remove(id);
      world.chaos.webhooks.push({ issue: id });
      world.log(`provider deletes #${id}`);
    },
  },
  remoteEdit: {
    weight: 4,
    async run(world) {
      const all = [...world.chaos.fake.issues.keys()];
      if (all.length === 0) return;
      const id = world.random.pick(all);
      const field = world.random.pick(['title', 'body', 'state', 'labels'] as const);
      world.chaos.fake.edit(id, {
        ...(field === 'title' && { title: fresh(world, 'remote-title') }),
        ...(field === 'body' && { body: fresh(world, 'remote-body') }),
        ...(field === 'state' && { state: world.random.pick(['open', 'closed'] as const) }),
        ...(field === 'labels' && { labels: someLabels(world.random) }),
      });
      world.chaos.webhooks.push({ issue: id });
      world.log(`provider edits ${field} of #${id}`);
    },
  },
  remoteComment: {
    weight: 3,
    async run(world) {
      const all = [...world.chaos.fake.issues.keys()];
      if (all.length === 0) return;
      const id = world.random.pick(all);
      const body = fresh(world, 'remote-comment');
      const comment = world.chaos.fake.comment(id, body, 'octocat');
      world.chaos.webhooks.push({ issue: id, comment: comment.externalId });
      world.log(`provider comments on #${id}`);
    },
  },
  remotePullRequest: {
    weight: 1,
    async run(world) {
      const all = [...world.chaos.fake.issues.keys()];
      if (all.length === 0) return;
      const number = 100 + world.random.int(0, 5);
      const target = world.random.pick(all);
      const state = world.random.pick(['open', 'draft', 'merged'] as const);
      world.chaos.fake.pullRequest(number, { body: `Closes #${target}`, state });
      world.chaos.webhooks.push({ issue: '', pull_request: String(number) });
      world.log(`provider pull request #${number} ${state} closes #${target}`);
    },
  },
  deliverWebhooks: { weight: 4, run: deliverWebhooks },
  work: {
    weight: 6,
    async run(world) {
      const ran = await world.work(world.random.int(1, 6));
      world.log(`worker ran ${ran} jobs`);
    },
  },
  poll: {
    weight: 2,
    async run(world) {
      await world.enqueuePoll();
      world.log('poll scheduled');
    },
  },
  fault: {
    weight: 3,
    async run(world) {
      const { faults } = world.chaos;
      const kind = world.random.pick([
        'down',
        'errors',
        'rateLimit',
        'crash',
        'interleave',
        'tailDown',
        'heal',
      ] as const);
      if (kind === 'down') faults.down = !faults.down;
      if (kind === 'errors') faults.errorRate = faults.errorRate > 0 ? 0 : 0.25;
      if (kind === 'rateLimit') faults.rateLimitedCalls = world.random.int(1, 6);
      if (kind === 'crash') faults.crashRate = faults.crashRate > 0 ? 0 : 0.3;
      if (kind === 'interleave') faults.interleaveRate = faults.interleaveRate > 0 ? 0 : 0.5;
      if (kind === 'tailDown') world.tailDown.value = !world.tailDown.value;
      if (kind === 'heal') world.chaos.heal();
      world.log(`fault ${kind}: ${JSON.stringify(faults)} tailDown=${world.tailDown.value}`);
    },
  },
};

/** Runs `count` seeded random steps: edits on both sides, faults, webhooks, and worker turns. */
export async function playSteps(world: World, count: number): Promise<void> {
  const entries = Object.entries(STEPS);
  const total = entries.reduce((sum, [, step]) => sum + step.weight, 0);
  for (let i = 0; i < count; i++) {
    let roll = world.random.next() * total;
    for (const [, step] of entries) {
      roll -= step.weight;
      if (roll < 0) {
        await step.run(world);
        break;
      }
    }
  }
}

export { deliverWebhooks };

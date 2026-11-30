import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { integrations } from '../db/schema/index.ts';
import { type SYNC_JOBS, syncJobHandlers } from '../jobs/handlers.ts';
import { type JobName, runJob } from '../jobs/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import { ProviderError } from '../providers/types.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { drainSyncJobs } from './drain-jobs.ts';
import { fakeProvider, fakeRepositories } from './fake-provider.ts';
import { createSync } from './index.ts';

const DELETES = [
  'sync.delete-issue',
  'sync.delete-comment',
  'sync.delete-label',
  'sync.delete-milestone',
];

/** An issue in a milestone, with a label and a comment, synced to one repository. */
async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/app', {
    pushNewIssues: true,
  });
  const fake = fakeProvider({ repo: 'acme/app' });
  const sync = createSync({
    ...env,
    providers: providerRegistry({ github: fakeRepositories({ 'acme/app': fake }) }),
  });
  const handlers = syncJobHandlers(sync);
  const label = await env.services.labels.create(owner, project.id, { name: 'bug' });
  const milestone = await env.services.milestones.create(owner, project.id, { title: 'v1.0' });
  const issue = await env.services.issues.create(owner, project.id, {
    title: 'Crash on start',
    labelIds: [label.id],
    milestone: milestone.id,
  });
  await env.services.comments.create(owner, issue.id, { body: 'Seen on 1.2' });
  const second = await env.services.issues.create(owner, project.id, { title: 'Second' });
  const note = await env.services.comments.create(owner, second.id, { body: 'Delete me' });
  await drainSyncJobs(env, sync);
  const setStatus = (status: 'active' | 'paused' | 'error') =>
    env.db.update(integrations).set({ status }).where(eq(integrations.id, integrationId));

  /** Runs every queued deletion once the way the worker does, and returns what is still queued. */
  async function runDeletes() {
    const queued = [];
    for (const name of DELETES as JobName[]) {
      for (const job of await env.jobs.boss.findJobs(name)) queued.push({ name, job });
    }
    await env.jobs.boss.deleteAllJobs();
    for (const { name, job } of queued) {
      const handler = handlers[name as (typeof SYNC_JOBS)[number]] as never;
      await runJob(env.jobs, name, { id: job.id, data: job.data, retryCount: 0 }, handler);
    }
    const left = [];
    for (const name of DELETES) left.push(...(await env.jobs.boss.findJobs(name)));
    return left;
  }

  async function deleteEverything() {
    await env.services.comments.remove(owner, note.id);
    await env.services.issues.remove(owner, issue.id);
    await env.services.labels.remove(owner, project.id, label.id);
    await env.services.milestones.remove(owner, milestone.id);
  }
  return { fake, integrationId, setStatus, runDeletes, deleteEverything };
}

describe.skipIf(!testDatabaseUrl)('deletions while sync is not running', () => {
  const t = useTestDatabase();

  test('deletions made while sync is paused wait, and reach the provider once it resumes', async () => {
    const env = t();
    const s = await setup(env);
    await s.setStatus('paused');

    await s.deleteEverything();
    const waiting = await s.runDeletes();

    expect(waiting.map((job) => job.name).sort()).toEqual([...DELETES].sort());
    for (const job of waiting) expect(job.startAfter.getTime()).toBeGreaterThan(Date.now());
    expect(s.fake.writes.filter((w) => w.kind.startsWith('delete'))).toEqual([]);

    await s.setStatus('active');
    expect(await s.runDeletes()).toEqual([]);
    expect(
      s.fake.writes
        .filter((w) => w.kind.startsWith('delete'))
        .map((w) => w.kind)
        .sort(),
    ).toEqual(['deleteComment', 'deleteIssue', 'deleteLabel', 'deleteMilestone']);
    expect([...s.fake.issues.values()].map((i) => i.fields.title)).toEqual(['Second']);
    expect([...s.fake.comments.values()].flat()).toEqual([]);
  });

  test('a deletion that stops sync with a refused token waits instead of ending', async () => {
    const env = t();
    const s = await setup(env);
    await s.deleteEverything();
    s.fake.fail(new ProviderError('auth', 'GitHub refused the Tail GitHub App.'));

    const waiting = await s.runDeletes();

    expect(waiting).toHaveLength(DELETES.length);
    s.fake.fail(null);
    await s.setStatus('active');
    expect(await s.runDeletes()).toEqual([]);
    expect(s.fake.issues.size).toBe(1);
  });

  test('a deletion for a removed integration ends, since nothing is left to delete for it', async () => {
    const env = t();
    const s = await setup(env);
    await s.deleteEverything();
    await env.db.delete(integrations).where(eq(integrations.id, s.integrationId));

    expect(await s.runDeletes()).toEqual([]);
  });
});

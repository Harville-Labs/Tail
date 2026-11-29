import { describe, expect, test } from 'bun:test';
import { eq, sql } from 'drizzle-orm';
import { connect } from '../db/client.ts';
import { externalLinks, integrations, pullOnOpen } from '../db/schema/index.ts';
import { startJobs } from '../jobs/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { NotFoundError } from './errors.ts';
import { createServices } from './index.ts';

async function linkedIssue(env: TestDb) {
  const owner = await createUser(env.db);
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const issue = await env.services.issues.create(owner, project.id, { title: 'Linked' });
  const [integration] = await env.db
    .insert(integrations)
    .values({
      projectId: project.id,
      provider: 'gitlab',
      baseUrl: 'https://api.github.com',
      repo: 'acme/app',
      tokenCiphertext: 'x',
      webhookSecretCiphertext: 'x',
    })
    .returning();
  if (!integration) throw new Error('Inserting the integration returned no row.');
  await env.db.insert(externalLinks).values({
    integrationId: integration.id,
    kind: 'issue',
    issueId: issue.id,
    externalId: '7',
    externalNumber: 7,
    externalUrl: 'https://github.com/acme/app/issues/7',
  });
  await env.jobs.boss.deleteAllJobs();
  return { owner, project, issue, integration };
}

const pulls = async (env: TestDb) =>
  (await env.jobs.boss.findJobs('sync.pull-issue')).map((job) => job.data);

describe.skipIf(!testDatabaseUrl)('pull on open', () => {
  const t = useTestDatabase();

  test('page views on two web replicas at once queue one pull per link', async () => {
    const env = t();
    const { owner, issue, integration } = await linkedIssue(env);
    const replica = connect(testDatabaseUrl ?? '', { max: 4 });
    const replicaJobs = await startJobs({ databaseUrl: testDatabaseUrl ?? '', role: 'web' });
    try {
      const other = createServices({ ...env, db: replica.db, jobs: replicaJobs });
      const views = Array.from({ length: 12 }, (_, i) =>
        (i % 2 === 0 ? env.services : other).externalLinks.requestPull(owner, issue.id),
      );
      const queued = await Promise.all(views);

      expect(queued.reduce((sum, n) => sum + n, 0)).toBe(1);
      expect(await pulls(env)).toEqual([{ integrationId: integration.id, externalId: '7' }]);
    } finally {
      await replicaJobs.stop();
      await replica.close();
    }
  });

  test('a view 30 seconds after the last pull queues another', async () => {
    const env = t();
    const { owner, issue } = await linkedIssue(env);
    expect(await env.services.externalLinks.requestPull(owner, issue.id)).toBe(1);
    await env.db.update(pullOnOpen).set({ requestedAt: sql`now() - interval '29 seconds'` });
    expect(await env.services.externalLinks.requestPull(owner, issue.id)).toBe(0);
    await env.db.update(pullOnOpen).set({ requestedAt: sql`now() - interval '30 seconds'` });
    expect(await env.services.externalLinks.requestPull(owner, issue.id)).toBe(1);
    expect(await pulls(env)).toHaveLength(2);
  });

  test('skips a token down to its rate-limit reserve and a stopped integration', async () => {
    const env = t();
    const { owner, issue, integration } = await linkedIssue(env);
    const now = new Date();
    const resetAt = new Date(now.getTime() + 600_000).toISOString();
    const setBudget = (remaining: number) =>
      env.db
        .update(integrations)
        .set({
          rateLimit: { limit: 5000, remaining, resetAt, observedAt: now.toISOString() },
        })
        .where(eq(integrations.id, integration.id));

    await setBudget(500);
    expect(await env.services.externalLinks.requestPull(owner, issue.id, now)).toBe(0);
    await setBudget(501);
    await env.db
      .update(integrations)
      .set({ status: 'error' })
      .where(eq(integrations.id, integration.id));
    expect(await env.services.externalLinks.requestPull(owner, issue.id, now)).toBe(0);
    await env.db
      .update(integrations)
      .set({ status: 'active' })
      .where(eq(integrations.id, integration.id));
    expect(await env.services.externalLinks.requestPull(owner, issue.id, now)).toBe(1);
  });

  test('a user who may not read the issue queues nothing', async () => {
    const env = t();
    const { issue } = await linkedIssue(env);
    const stranger = await createUser(env.db);
    await expect(env.services.externalLinks.requestPull(stranger, issue.id)).rejects.toThrow(
      NotFoundError,
    );
    expect(await pulls(env)).toEqual([]);
  });
});

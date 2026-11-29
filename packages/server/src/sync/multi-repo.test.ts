import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { externalLinks } from '../db/schema/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { fakeProvider, fakeRepositories } from './fake-provider.ts';
import { createSync } from './index.ts';

async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const connect = (repo: string, pushNewIssues: boolean) =>
    env.services.integrations.create(owner, project.id, {
      provider: 'github',
      repo,
      token: 'test-token',
      pushNewIssues,
    });
  const a = (await connect('acme/a', false)).integration;
  const b = (await connect('acme/b', true)).integration;
  const fakeA = fakeProvider({ repo: 'acme/a' });
  const fakeB = fakeProvider({ repo: 'acme/b' });
  const github = fakeRepositories({ 'acme/a': fakeA, 'acme/b': fakeB });
  const sync = createSync({ ...env, providers: providerRegistry({ github }) });
  await env.jobs.boss.deleteAllJobs();
  return { owner, project, a, b, fakeA, fakeB, sync };
}

describe.skipIf(!testDatabaseUrl)('sync with several repositories', () => {
  const t = useTestDatabase();

  test('editing an issue imported from one repository creates nothing in another', async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fakeA.open({ title: 'From A' });
    await s.sync.pullIssue({ integrationId: s.a.id, externalId: remote.externalId });
    const [link] = await env.db
      .select()
      .from(externalLinks)
      .where(eq(externalLinks.externalId, remote.externalId));
    if (!link?.issueId) throw new Error('The issue from A was not imported.');
    const issue = await env.services.issues.get(s.owner, link.issueId);

    await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      title: 'Edited in Tail',
    });
    await s.sync.pushIssue({ issueId: issue.id });

    expect(s.fakeA.issues.get(remote.externalId)?.fields.title).toBe('Edited in Tail');
    expect(s.fakeB.writes).toEqual([]);
    expect(s.fakeB.issues.size).toBe(0);
  });
});

import { describe, expect, test } from 'bun:test';
import type { IssueId } from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import { externalLinks } from '../db/schema/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { type FakeProvider, fakeProvider, fakeRepositories } from './fake-provider.ts';
import { createSync } from './index.ts';

async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const connect = async (repo: string, pushNewIssues: boolean) => {
    const { integrationId } = await connectGitHubRepository(env, project.id, repo, {
      pushNewIssues,
    });
    return env.services.integrations.get(owner, integrationId);
  };
  const a = await connect('acme/a', true);
  const b = await connect('acme/b', true);
  const fakeA = fakeProvider({ repo: 'acme/a' });
  const fakeB = fakeProvider({ repo: 'acme/b' });
  const github = fakeRepositories({ 'acme/a': fakeA, 'acme/b': fakeB });
  const sync = createSync({ ...env, providers: providerRegistry({ github }) });
  await env.jobs.boss.deleteAllJobs();

  /** Runs queued pushes, and the pushes they queue, the way the worker would. */
  async function drainPushes() {
    for (let round = 0; round < 5; round += 1) {
      const queued = await env.jobs.boss.findJobs('sync.push-issue');
      if (queued.length === 0) return;
      await env.jobs.boss.deleteAllJobs();
      for (const job of queued) await sync.pushIssue(job.data as { issueId: IssueId });
    }
    throw new Error('Pushes kept queueing more pushes.');
  }

  async function imported(integrationId: string, externalId: string) {
    const [link] = await env.db
      .select()
      .from(externalLinks)
      .where(
        and(
          eq(externalLinks.integrationId, integrationId as never),
          eq(externalLinks.externalId, externalId),
        ),
      );
    if (!link?.issueId) throw new Error(`No link for ${externalId}.`);
    return env.services.issues.get(owner, link.issueId);
  }

  return { owner, project, a, b, fakeA, fakeB, sync, drainPushes, imported };
}

function only(fake: FakeProvider) {
  const [issue, ...rest] = fake.issues.values();
  if (!issue || rest.length > 0) throw new Error(`Expected one issue, found ${fake.issues.size}.`);
  return issue;
}

describe.skipIf(!testDatabaseUrl)('sync with several repositories', () => {
  const t = useTestDatabase();

  test('editing an issue imported from one repository creates nothing in another', async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fakeA.open({ title: 'From A' });
    await s.sync.pullIssue({ integrationId: s.a.id, externalId: remote.externalId });
    const issue = await s.imported(s.a.id, remote.externalId);

    await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      title: 'Edited in Tail',
    });
    await s.drainPushes();

    expect(s.fakeA.issues.get(remote.externalId)?.fields.title).toBe('Edited in Tail');
    expect(s.fakeB.writes).toEqual([]);
    expect(s.fakeB.issues.size).toBe(0);
  });

  test('a new issue goes only into the repositories chosen for it', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.issues.create(s.owner, s.project.id, {
      title: 'Only A',
      repositories: ['acme/a'],
    });
    await env.services.issues.create(s.owner, s.project.id, {
      title: 'Tail only',
      repositories: [],
    });
    await s.drainPushes();
    await s.sync.poll({ integrationId: s.a.id });
    await s.sync.poll({ integrationId: s.b.id });

    expect([...s.fakeA.issues.values()].map((i) => i.fields.title)).toEqual(['Only A']);
    expect(s.fakeB.issues.size).toBe(0);
  });

  test('with no choice a new issue goes into every repository selected by default', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Both' });
    await s.drainPushes();
    const inA = only(s.fakeA);
    const inB = only(s.fakeB);
    expect(inA.copies).toEqual([inB.url]);
    expect(inB.copies).toEqual([inA.url]);
    const repositories = await env.services.repositories.listForIssue(s.owner, issue.id);
    expect(repositories.map((r) => [r.repo, r.state])).toEqual([
      ['acme/a', 'linked'],
      ['acme/b', 'linked'],
    ]);
  });

  test('opening an issue in another repository links both copies to each other', async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fakeA.open({ title: 'From A', body: 'Steps' });
    await s.sync.pullIssue({ integrationId: s.a.id, externalId: remote.externalId });
    const issue = await s.imported(s.a.id, remote.externalId);

    const before = await env.services.repositories.listForIssue(s.owner, issue.id);
    expect(before.map((r) => r.state)).toEqual(['linked', 'available']);
    const pending = await env.services.repositories.addToIssue(s.owner, issue.id, 'acme/b');
    expect(pending.map((r) => r.state)).toEqual(['linked', 'pending']);
    await s.drainPushes();

    const inA = only(s.fakeA);
    const inB = only(s.fakeB);
    expect(inB.fields).toMatchObject({ title: 'From A', body: 'Steps' });
    expect(inB.copies).toEqual([remote.url]);
    expect(inA.copies).toEqual([inB.url]);
    expect(inA.fields.body).toBe('Steps');
    expect((await env.services.issues.get(s.owner, issue.id)).body).toBe('Steps');

    await s.sync.pullIssue({ integrationId: s.a.id, externalId: remote.externalId });
    const writes = s.fakeA.writes.length + s.fakeB.writes.length;
    await s.sync.poll({ integrationId: s.a.id });
    await s.sync.poll({ integrationId: s.b.id });
    await s.drainPushes();
    expect(s.fakeA.writes.length + s.fakeB.writes.length).toBe(writes);
  });

  test('a body edited on one copy reaches Tail and the other copy, footers intact', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Both' });
    await s.drainPushes();
    const inA = only(s.fakeA);
    s.fakeA.edit(inA.externalId, { body: 'Edited on A' }, new Date(Date.now() + 60_000));
    await s.sync.pullIssue({ integrationId: s.a.id, externalId: inA.externalId });
    await s.drainPushes();

    expect((await env.services.issues.get(s.owner, issue.id)).body).toBe('Edited on A');
    const inB = only(s.fakeB);
    expect(inB.fields.body).toBe('Edited on A');
    expect(inB.copies).toEqual([inA.url]);
    expect(only(s.fakeA).copies).toEqual([inB.url]);
  });

  test('an issue unlinked from a repository is opened there again only when someone asks', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await env.services.issues.create(s.owner, s.project.id, {
      title: 'Only A',
      repositories: ['acme/a'],
    });
    await s.drainPushes();
    const first = only(s.fakeA);
    s.fakeA.remove(first.externalId);
    await s.sync.pushIssue({ issueId: issue.id });
    await s.sync.poll({ integrationId: s.a.id });
    expect(s.fakeA.issues.size).toBe(0);

    const states = await env.services.repositories.listForIssue(s.owner, issue.id);
    expect(states.map((r) => r.state)).toEqual(['available', 'available']);
    await env.services.repositories.addToIssue(s.owner, issue.id, 'acme/a');
    await s.drainPushes();
    expect([...s.fakeA.issues.values()].map((i) => i.fields.title)).toEqual(['Only A']);
  });

  test('a pull request in one repository closes an issue it names in another', async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fakeA.open({ title: 'Crash' });
    await s.sync.pullIssue({ integrationId: s.a.id, externalId: remote.externalId });
    const issue = await s.imported(s.a.id, remote.externalId);
    s.fakeB.pullRequest(100, {
      body: `Fixes acme/a#${remote.number}. Fixes other/app#${remote.number}`,
      state: 'merged',
    });
    s.fakeB.pullRequest(101, { body: `Fixes ${remote.url}`, state: 'open' });

    await s.sync.linkPullRequest({ integrationId: s.b.id, externalId: '100' });
    await s.sync.linkPullRequest({ integrationId: s.b.id, externalId: '101' });

    expect((await env.services.issues.get(s.owner, issue.id)).status.name).toBe('Done');
    const links = await env.services.externalLinks.listForIssue(s.owner, issue.id);
    expect(links.map((l) => [l.kind, l.repo, l.externalNumber, l.closesIssue])).toEqual([
      ['issue', 'acme/a', remote.number, null],
      ['pull_request', 'acme/b', 100, true],
      ['pull_request', 'acme/b', 101, true],
    ]);
  });
});

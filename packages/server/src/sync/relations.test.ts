import { describe, expect, test } from 'bun:test';
import type { IssueId } from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import { externalLinks, integrations } from '../db/schema/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import type { RelationSupport } from '../providers/types.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { fakeProvider, fakeRepositories, GITHUB_LIKE } from './fake-provider.ts';
import { createSync, type Sync } from './index.ts';

async function harness(env: TestDb, sync: Sync, owner: Awaited<ReturnType<typeof createUser>>) {
  /** Runs queued pushes, and the pushes they queue, the way the worker would. */
  async function drainPushes() {
    for (let round = 0; round < 6; round += 1) {
      const queued = await env.jobs.boss.findJobs('sync.push-issue');
      if (queued.length === 0) return;
      await env.jobs.boss.deleteAllJobs();
      for (const job of queued) await sync.pushIssue(job.data as { issueId: IssueId });
    }
    throw new Error('Pushes kept queueing more pushes.');
  }

  async function linkOf(issueId: IssueId) {
    const [link] = await env.db
      .select()
      .from(externalLinks)
      .where(and(eq(externalLinks.issueId, issueId), eq(externalLinks.kind, 'issue')));
    if (!link) throw new Error(`Issue ${issueId} is not linked.`);
    return link;
  }

  async function imported(externalId: string, integrationId: string) {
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
  return { drainPushes, linkOf, imported };
}

async function github(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const connect = (repo: string) =>
    connectGitHubRepository(env, project.id, repo, { pushNewIssues: true });
  const a = await connect('acme/a');
  const b = await connect('acme/b');
  const fakeA = fakeProvider({ repo: 'acme/a', relations: GITHUB_LIKE });
  const fakeB = fakeProvider({ repo: 'acme/b', relations: GITHUB_LIKE });
  const provider = fakeRepositories({ 'acme/a': fakeA, 'acme/b': fakeB });
  const sync = createSync({ ...env, providers: providerRegistry({ github: provider }) });
  await env.jobs.boss.deleteAllJobs();
  const issue = (title: string, repositories = [a.integrationId]) =>
    env.services.issues.create(owner, project.id, { title, repositories });
  return { owner, project, a, b, fakeA, fakeB, sync, issue, ...(await harness(env, sync, owner)) };
}

async function gitlab(env: TestDb, options: { relations: RelationSupport; refuse?: boolean }) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const { integration } = await env.services.integrations.create(owner, project.id, {
    provider: 'gitlab',
    repo: 'group/app',
    token: 'test-token',
    pushNewIssues: true,
  });
  const fake = fakeProvider({
    repo: 'group/app',
    relations: options.relations,
    ...(options.refuse && { refuseBlocking: true }),
  });
  const sync = createSync({ ...env, providers: providerRegistry({ gitlab: fake.provider }) });
  await env.jobs.boss.deleteAllJobs();
  const issue = (title: string) => env.services.issues.create(owner, project.id, { title });
  return { owner, project, integration, fake, sync, issue, ...(await harness(env, sync, owner)) };
}

const numberOf = async (
  s: { linkOf: (id: IssueId) => Promise<{ externalNumber: number | null }> },
  id: IssueId,
) => (await s.linkOf(id)).externalNumber as number;

describe.skipIf(!testDatabaseUrl)('relation sync with GitHub', () => {
  const t = useTestDatabase();

  test('a sub-issue added in Tail becomes a sub-issue on GitHub, once', async () => {
    const env = t();
    const s = await github(env);
    const epic = await s.issue('Epic');
    const child = await s.issue('Child');
    await s.drainPushes();
    await env.services.relations.setParent(s.owner, child.id, { parentId: epic.id });
    await s.drainPushes();

    const childNumber = await numberOf(s, child.id);
    const remote = s.fakeA.issues.get(String(childNumber));
    expect(remote?.relations?.parent).toBe(s.fakeA.ref(await numberOf(s, epic.id)));
    const writes = s.fakeA.writes.filter((w) => w.kind === 'updateRelations');
    expect(writes).toEqual([{ kind: 'updateRelations', externalId: String(childNumber) }]);

    await s.sync.pullIssue({ integrationId: s.a.integrationId, externalId: String(childNumber) });
    expect(s.fakeA.writes.filter((w) => w.kind === 'updateRelations')).toHaveLength(1);
    expect((await env.services.issues.get(s.owner, child.id)).parent?.id).toBe(epic.id);
  });

  test('a sub-issue added on GitHub becomes a sub-issue in Tail', async () => {
    const env = t();
    const s = await github(env);
    const epic = s.fakeA.open({ title: 'Epic' });
    const child = s.fakeA.open({ title: 'Child' });
    for (const remote of [epic, child]) {
      await s.sync.pullIssue({ integrationId: s.a.integrationId, externalId: remote.externalId });
    }
    s.fakeA.relate(child.externalId, { parent: s.fakeA.ref(epic.number) });
    await s.sync.pullIssue({ integrationId: s.a.integrationId, externalId: child.externalId });

    const tailChild = await s.imported(child.externalId, s.a.integrationId);
    const tailEpic = await s.imported(epic.externalId, s.a.integrationId);
    expect(tailChild.parent?.id).toBe(tailEpic.id);
    expect((await env.services.issues.get(s.owner, tailEpic.id)).subIssues.total).toBe(1);

    s.fakeA.relate(child.externalId, { parent: null });
    await s.sync.pullIssue({ integrationId: s.a.integrationId, externalId: child.externalId });
    expect((await env.services.issues.get(s.owner, tailChild.id)).parent).toBeNull();
    expect(s.fakeA.writes.filter((w) => w.kind === 'updateRelations')).toEqual([]);
  });

  test('a parent not linked yet waits, and is pushed once the parent is linked', async () => {
    const env = t();
    const s = await github(env);
    const epic = await s.issue('Epic', []);
    const child = await s.issue('Child');
    await s.drainPushes();
    await env.services.relations.setParent(s.owner, child.id, { parentId: epic.id });
    await s.drainPushes();
    const childNumber = String(await numberOf(s, child.id));
    expect(s.fakeA.issues.get(childNumber)?.relations?.parent).toBeNull();

    await env.services.repositories.addToIssue(s.owner, epic.id, s.a.integrationId);
    await s.drainPushes();
    expect(s.fakeA.issues.get(childNumber)?.relations?.parent).toBe(
      s.fakeA.ref(await numberOf(s, epic.id)),
    );
  });

  test('a dependency added on GitHub, across repositories, blocks the issue in Tail', async () => {
    const env = t();
    const s = await github(env);
    const blocked = s.fakeA.open({ title: 'Needs the API' });
    const blocker = s.fakeB.open({ title: 'The API' });
    await s.sync.pullIssue({ integrationId: s.a.integrationId, externalId: blocked.externalId });
    await s.sync.pullIssue({ integrationId: s.b.integrationId, externalId: blocker.externalId });
    s.fakeA.relate(blocked.externalId, { blockedBy: [s.fakeB.ref(blocker.number)] });
    await s.sync.pullIssue({ integrationId: s.a.integrationId, externalId: blocked.externalId });

    const tailBlocked = await s.imported(blocked.externalId, s.a.integrationId);
    const tailBlocker = await s.imported(blocker.externalId, s.b.integrationId);
    const view = await env.services.relations.forIssue(s.owner, tailBlocked.id);
    expect(view.relations.blocked_by.map((i) => i.id)).toEqual([tailBlocker.id]);
    expect((await env.services.issues.get(s.owner, tailBlocked.id)).blocked).toBe(true);
    expect(s.fakeA.writes.filter((w) => w.kind === 'updateRelations')).toEqual([]);
  });

  test('a blocker on GitHub that Tail does not know stays there when Tail adds another', async () => {
    const env = t();
    const s = await github(env);
    const blocked = await s.issue('Blocked');
    const blocker = await s.issue('Blocker');
    await s.drainPushes();
    const number = String(await numberOf(s, blocked.id));
    s.fakeA.relate(number, { blockedBy: ['elsewhere/repo#9'] });
    await env.services.relations.add(s.owner, blocked.id, {
      side: 'blocked_by',
      issueId: blocker.id,
    });
    await s.drainPushes();
    expect(s.fakeA.issues.get(number)?.relations?.blockedBy).toEqual([
      s.fakeA.ref(await numberOf(s, blocker.id)),
      'elsewhere/repo#9',
    ]);
  });

  test('closing an issue as a duplicate tells GitHub which issue it duplicates', async () => {
    const env = t();
    const s = await github(env);
    const original = await s.issue('Original');
    const copy = await s.issue('Copy');
    await s.drainPushes();
    await env.services.relations.add(s.owner, copy.id, {
      side: 'duplicate_of',
      issueId: original.id,
    });
    await s.drainPushes();
    const number = String(await numberOf(s, copy.id));
    expect(s.fakeA.issues.get(number)?.fields.state).toBe('closed');
    expect(s.fakeA.duplicates.get(number)).toBe(s.fakeA.ref(await numberOf(s, original.id)));
  });
});

describe.skipIf(!testDatabaseUrl)('relation sync with GitLab', () => {
  const t = useTestDatabase();

  test('with blocking links (a paid tier), a blocker added in Tail is linked on GitLab', async () => {
    const env = t();
    const s = await gitlab(env, { relations: { parent: null, blockedBy: 'instance' } });
    const blocked = await s.issue('Blocked');
    const blocker = await s.issue('Blocker');
    const epic = await s.issue('Epic');
    await s.drainPushes();
    await env.services.relations.add(s.owner, blocker.id, { side: 'blocks', issueId: blocked.id });
    await env.services.relations.setParent(s.owner, blocked.id, { parentId: epic.id });
    await s.drainPushes();
    const remote = s.fake.issues.get(String(await numberOf(s, blocked.id)));
    expect(remote?.relations).toEqual({ blockedBy: [s.fake.ref(await numberOf(s, blocker.id))] });

    await env.services.relations.remove(s.owner, blocker.id, {
      side: 'blocks',
      issueId: blocked.id,
    });
    await s.drainPushes();
    expect(s.fake.issues.get(remote?.externalId ?? '')?.relations).toEqual({ blockedBy: [] });
  });

  test('without blocking links, relations stay in Tail and nothing is written', async () => {
    const env = t();
    const s = await gitlab(env, { relations: { parent: null, blockedBy: null } });
    const blocked = await s.issue('Blocked');
    const blocker = await s.issue('Blocker');
    await s.drainPushes();
    await env.services.relations.add(s.owner, blocker.id, { side: 'blocks', issueId: blocked.id });
    await s.drainPushes();
    await s.sync.pullIssue({
      integrationId: s.integration.id,
      externalId: String(await numberOf(s, blocked.id)),
    });
    expect(s.fake.writes.filter((w) => w.kind === 'updateRelations')).toEqual([]);
    expect((await env.services.issues.get(s.owner, blocked.id)).blocked).toBe(true);
    const link = await s.linkOf(blocked.id);
    expect(link.baseSnapshot).not.toHaveProperty('blockedBy');
  });

  test('a GitLab tier that refuses blocking links is remembered, and Tail keeps the relation', async () => {
    const env = t();
    const s = await gitlab(env, {
      relations: { parent: null, blockedBy: 'instance' },
      refuse: true,
    });
    const blocked = await s.issue('Blocked');
    const blocker = await s.issue('Blocker');
    const other = await s.issue('Other');
    await s.drainPushes();
    await env.services.relations.add(s.owner, blocker.id, { side: 'blocks', issueId: blocked.id });
    await s.drainPushes();
    const [row] = await env.db
      .select()
      .from(integrations)
      .where(eq(integrations.id, s.integration.id));
    expect(row?.unsupportedFields).toEqual(['blockedBy']);
    expect(row?.status).toBe('active');
    expect((await env.services.issues.get(s.owner, blocked.id)).blocked).toBe(true);
    expect((await s.linkOf(blocked.id)).baseSnapshot).toMatchObject({ blockedBy: [] });

    await env.services.relations.add(s.owner, other.id, { side: 'blocks', issueId: blocked.id });
    await s.drainPushes();
    expect(s.fake.writes.filter((w) => w.kind === 'updateRelations')).toHaveLength(1);
    expect(
      (await env.services.relations.forIssue(s.owner, blocked.id)).relations.blocked_by,
    ).toHaveLength(2);
  });
});

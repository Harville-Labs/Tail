import { describe, expect, test } from 'bun:test';
import type { IntegrationId, IssueType } from '@tail/domain';
import { eq } from 'drizzle-orm';
import { externalLinks } from '../db/schema/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { drainSyncJobs } from './drain-jobs.ts';
import { fakeProvider } from './fake-provider.ts';
import { createSync } from './index.ts';

const GITHUB = 'https://api.github.com';

/** A project synced with one fake repository, with Alice and Bob as members. */
async function setup(env: TestDb, options: { types?: readonly IssueType[] } = {}) {
  const owner = await createUser(env.db, { name: 'Owner', instanceRole: 'admin' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const member = async (name: string) => {
    const user = await createUser(env.db, { name });
    await env.services.memberships.add(owner, project.id, { email: user.email, role: 'member' });
    return user;
  };
  const alice = await member('Alice');
  const bob = await member('Bob');
  const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/app', {
    pushNewIssues: true,
  });
  const fake = fakeProvider({ ...(options.types && { types: options.types }) });
  const sync = createSync({ ...env, providers: providerRegistry({ github: fake.provider }) });
  const drain = () => drainSyncJobs(env, sync);
  const link = (userId: typeof alice.userId, login: string) =>
    env.services.accountLinks.setByAdmin(owner, {
      userId,
      provider: 'github',
      baseUrl: GITHUB,
      login,
    });
  const unlink = async (userId: typeof alice.userId) => {
    for (const row of await env.services.accountLinks.listFor(owner, userId)) {
      await env.services.accountLinks.remove(owner, row.id);
    }
  };
  const created = await env.services.issues.create(owner, project.id, { title: 'Crash' });
  await drain();
  const [remote] = fake.issues.values();
  if (!remote) throw new Error('The issue was not pushed.');
  const issue = () => env.services.issues.get(owner, created.id);
  const update = async (patch: Record<string, unknown>) => {
    const { version } = await issue();
    await env.services.issues.update(owner, created.id, { version, ...patch });
    await drain();
  };
  const pull = async () => {
    await sync.pullIssue({ integrationId: integrationId as IntegrationId, externalId: '1' });
    await drain();
  };
  const onGitHub = () => fake.issues.get(remote.externalId)?.fields;
  const unmatched = async () => {
    const [row] = await env.db
      .select({ unmatched: externalLinks.unmatchedAssignees })
      .from(externalLinks)
      .where(eq(externalLinks.issueId, created.id));
    return row?.unmatched;
  };
  const shown = async () =>
    (await env.services.externalLinks.listForIssue(owner, created.id))[0]?.externalAssignees;
  const updates = () => fake.writes.filter((write) => write.kind === 'updateIssue').length;
  /** Imports an issue opened on GitHub with no type and returns its Tail copy's id. */
  const imported = async () => {
    const opened = fake.open({ title: 'Opened on GitHub' });
    await sync.pullIssue({
      integrationId: integrationId as IntegrationId,
      externalId: opened.externalId,
    });
    const [row] = await env.db
      .select({ issueId: externalLinks.issueId })
      .from(externalLinks)
      .where(eq(externalLinks.externalId, opened.externalId));
    if (!row?.issueId) throw new Error('The issue was not imported.');
    const issueId = row.issueId;
    return {
      issue: () => env.services.issues.get(owner, issueId),
      onGitHub: () => fake.issues.get(opened.externalId)?.fields,
      pull: () =>
        sync.pullIssue({
          integrationId: integrationId as IntegrationId,
          externalId: opened.externalId,
        }),
      update: async (patch: Record<string, unknown>) => {
        const { version } = await env.services.issues.get(owner, issueId);
        await env.services.issues.update(owner, issueId, { version, ...patch });
        await drain();
      },
    };
  };
  return {
    owner,
    imported,
    alice,
    bob,
    fake,
    drain,
    link,
    unlink,
    issue,
    update,
    pull,
    onGitHub,
    unmatched,
    shown,
    updates,
  };
}

describe.skipIf(!testDatabaseUrl)('assignee sync through linked accounts', () => {
  const t = useTestDatabase();

  test('a Tail assignee with a linked, assignable account is assigned on GitHub', async () => {
    const s = await setup(t());
    await s.link(s.alice.userId, 'Alice');
    s.fake.assignable.add('alice');
    await s.update({ assigneeId: s.alice.userId });
    expect(s.onGitHub()?.assignees).toEqual(['alice']);
  });

  test('an assignee set on GitHub becomes the Tail assignee when the login is linked', async () => {
    const s = await setup(t());
    await s.link(s.bob.userId, 'bob');
    s.fake.edit('1', { assignees: ['bob'] });
    await s.pull();
    expect((await s.issue()).assignee?.id).toBe(s.bob.userId);
    expect(await s.unmatched()).toEqual([]);
  });

  test('several GitHub assignees map the first linked member and keep the rest, both ways', async () => {
    const s = await setup(t());
    await s.link(s.alice.userId, 'alice');
    await s.link(s.bob.userId, 'bob');
    s.fake.assignable.add('bob');
    s.fake.edit('1', { assignees: ['dave', 'alice', 'carol'] });
    await s.pull();
    expect((await s.issue()).assignee?.id).toBe(s.alice.userId);
    expect(await s.unmatched()).toEqual(['carol', 'dave']);
    expect(await s.shown()).toEqual(['carol', 'dave']);

    await s.update({ assigneeId: s.bob.userId });
    expect(s.onGitHub()?.assignees).toEqual(['bob', 'carol', 'dave']);
    const before = s.updates();
    await s.pull();
    expect(s.updates()).toBe(before);
    expect((await s.issue()).assignee?.id).toBe(s.bob.userId);
  });

  test('a GitHub assignee with no linked account is kept, shown, and never dropped', async () => {
    const s = await setup(t());
    s.fake.edit('1', { assignees: ['carol'] });
    await s.pull();
    expect((await s.issue()).assignee).toBeNull();
    expect(await s.shown()).toEqual(['carol']);
    await s.update({ title: 'Crash on start' });
    expect(s.onGitHub()).toMatchObject({ title: 'Crash on start', assignees: ['carol'] });
  });

  test('after an account is unlinked, its login no longer maps to the person', async () => {
    const s = await setup(t());
    await s.link(s.bob.userId, 'bob');
    await s.unlink(s.bob.userId);
    s.fake.edit('1', { assignees: ['bob'] });
    await s.pull();
    expect((await s.issue()).assignee).toBeNull();
    expect(await s.unmatched()).toEqual(['bob']);
  });

  test('unlinking the Tail assignee’s account leaves them assigned on GitHub', async () => {
    const s = await setup(t());
    await s.link(s.bob.userId, 'bob');
    s.fake.edit('1', { assignees: ['bob'] });
    await s.pull();
    expect((await s.issue()).assignee?.id).toBe(s.bob.userId);

    await s.unlink(s.bob.userId);
    await s.update({ title: 'Crash on start' });
    await s.pull();
    expect(s.onGitHub()).toMatchObject({ title: 'Crash on start', assignees: ['bob'] });
  });

  test('a linked login of someone outside the project is not mapped', async () => {
    const s = await setup(t());
    const eve = await createUser(t().db, { name: 'Eve' });
    await s.link(eve.userId, 'eve');
    s.fake.edit('1', { assignees: ['eve'] });
    await s.pull();
    expect((await s.issue()).assignee).toBeNull();
    expect(await s.unmatched()).toEqual(['eve']);
  });

  test('a login GitHub may not assign is not pushed, and the Tail assignee stays', async () => {
    const s = await setup(t());
    await s.link(s.alice.userId, 'alice');
    await s.update({ assigneeId: s.alice.userId });
    expect(s.onGitHub()?.assignees).toEqual([]);
    s.fake.edit('1', { title: 'Crash, edited on GitHub' });
    await s.pull();
    expect((await s.issue()).assignee?.id).toBe(s.alice.userId);
    expect(s.onGitHub()?.assignees).toEqual([]);
  });

  test('unassigning on GitHub clears the Tail assignee', async () => {
    const s = await setup(t());
    await s.link(s.alice.userId, 'alice');
    s.fake.assignable.add('alice');
    await s.update({ assigneeId: s.alice.userId });
    s.fake.edit('1', { assignees: [] });
    await s.pull();
    expect((await s.issue()).assignee).toBeNull();
  });

  test('linking an account maps an issue already assigned to that login on GitHub', async () => {
    const s = await setup(t());
    s.fake.edit('1', { assignees: ['alice'] });
    await s.pull();
    expect((await s.issue()).assignee).toBeNull();
    await s.link(s.alice.userId, 'alice');
    await s.drain();
    expect((await s.issue()).assignee?.id).toBe(s.alice.userId);
    expect(await s.unmatched()).toEqual([]);
  });
});

describe.skipIf(!testDatabaseUrl)('issue type sync', () => {
  const t = useTestDatabase();

  test('a Tail type change is pushed, and a GitHub type change is pulled', async () => {
    const s = await setup(t());
    await s.update({ type: 'bug' });
    expect(s.onGitHub()?.type).toBe('bug');
    s.fake.edit('1', { type: 'feature' });
    await s.pull();
    expect((await s.issue()).type).toBe('feature');
  });

  test('an issue imported with no type keeps Tail’s default there, and a Tail type change is pushed', async () => {
    const s = await setup(t());
    const first = await s.imported();
    expect((await first.issue()).type).toBe('task');
    await first.update({ type: 'bug' });
    expect(first.onGitHub()?.type).toBe('bug');

    const second = await s.imported();
    const before = s.updates();
    await second.pull();
    expect(second.onGitHub()?.type).toBeNull();
    expect(s.updates()).toBe(before);
    await second.update({ type: 'feature' });
    expect(second.onGitHub()?.type).toBe('feature');
  });

  test('a Tail type the repository lacks is written as no type and never flip-flops', async () => {
    const s = await setup(t(), { types: ['bug', 'feature', 'task'] });
    await s.update({ type: 'feedback' });
    expect(s.onGitHub()?.type).toBeNull();
    const before = s.updates();
    await s.pull();
    await s.update({ title: 'Crash, again' });
    await s.pull();
    expect((await s.issue()).type).toBe('feedback');
    expect(s.onGitHub()?.type).toBeNull();
    expect(s.updates()).toBe(before + 1);
  });
});

describe.skipIf(!testDatabaseUrl)('state and close reason round trips', () => {
  const t = useTestDatabase();

  test('closing and reopening on either side round-trips', async () => {
    const s = await setup(t());
    await s.update({ status: 'Done' });
    expect(s.onGitHub()).toMatchObject({ state: 'closed', closeReason: 'completed' });
    s.fake.edit('1', { state: 'open', closeReason: null });
    await s.pull();
    expect((await s.issue()).status.category).toBe('unstarted');
    s.fake.edit('1', { state: 'closed', closeReason: 'completed' });
    await s.pull();
    expect((await s.issue()).status.category).toBe('completed');
    await s.update({ status: 'Todo' });
    expect(s.onGitHub()).toMatchObject({ state: 'open', closeReason: null });
  });

  test('a new close reason on a closed issue round-trips both ways', async () => {
    const s = await setup(t());
    await s.update({ status: 'Done' });
    await s.update({ status: 'Canceled' });
    expect(s.onGitHub()).toMatchObject({ state: 'closed', closeReason: 'not_planned' });
    s.fake.edit('1', { closeReason: 'completed' });
    await s.pull();
    expect((await s.issue()).status.category).toBe('completed');
    const before = s.updates();
    await s.pull();
    expect(s.updates()).toBe(before);
  });
});

import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { externalLinks, issueEvents } from '../db/schema/index.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { ForbiddenError, InvalidInputError, NotFoundError } from './errors.ts';
import { linkIssue } from './sync-links.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const member = await createUser(db, { name: 'Member' });
  const viewer = await createUser(db, { name: 'Viewer' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
  await services.memberships.add(owner, project.id, { email: viewer.email, role: 'viewer' });
  const issue = (title: string) => services.issues.create(owner, project.id, { title });
  return { owner, member, viewer, project, issue };
}

describe.skipIf(!testDatabaseUrl)('sub-issues', () => {
  const t = useTestDatabase();

  test('an epic lists its sub-issues and counts the closed ones', async () => {
    const env = t();
    const { owner, issue } = await setup(env);
    const epic = await issue('Epic');
    const children = [await issue('One'), await issue('Two'), await issue('Three')];
    for (const child of children) {
      await env.services.relations.setParent(owner, child.id, { parentId: epic.id });
    }
    const [first] = children;
    if (!first) throw new Error('No child');
    await env.services.issues.update(owner, first.id, { version: first.version, status: 'Done' });

    const view = await env.services.relations.forIssue(owner, epic.id);
    expect(view.subIssues.map((child) => child.key)).toEqual(['TAIL-2', 'TAIL-3', 'TAIL-4']);
    expect(view.progress).toEqual({ closed: 1, total: 3, points: null });
    expect((await env.services.issues.get(owner, epic.id)).subIssues).toEqual({
      closed: 1,
      total: 3,
    });
    const child = await env.services.issues.get(owner, first.id);
    expect(child.parent).toEqual({ id: epic.id, key: 'TAIL-1', title: 'Epic' });
    expect((await env.services.relations.forIssue(owner, first.id)).parent?.key).toBe('TAIL-1');
  });

  test('an epic totals the estimates of its sub-issues, closed and all', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const epic = await env.services.issues.create(owner, project.id, { title: 'Epic' });
    const done = await env.services.issues.create(owner, project.id, {
      title: 'Done',
      estimate: 3,
      status: 'Done',
    });
    const open = await env.services.issues.create(owner, project.id, {
      title: 'Open',
      estimate: 2,
    });
    const unestimated = await env.services.issues.create(owner, project.id, { title: 'None' });
    for (const child of [done, open, unestimated]) {
      await env.services.relations.setParent(owner, child.id, { parentId: epic.id });
    }
    expect((await env.services.relations.forIssue(owner, epic.id)).progress).toEqual({
      closed: 1,
      total: 3,
      points: { closed: 3, total: 5 },
    });
  });

  test('a parent that would make a loop is refused, however deep', async () => {
    const env = t();
    const { owner, issue } = await setup(env);
    const a = await issue('A');
    const b = await issue('B');
    const c = await issue('C');
    await env.services.relations.setParent(owner, b.id, { parentId: a.id });
    await env.services.relations.setParent(owner, c.id, { parentId: b.id });
    await expect(env.services.relations.setParent(owner, a.id, { parentId: c.id })).rejects.toThrow(
      InvalidInputError,
    );
    await expect(env.services.relations.setParent(owner, a.id, { parentId: a.id })).rejects.toThrow(
      InvalidInputError,
    );
  });

  test('a parent must be in the same project', async () => {
    const env = t();
    const { owner, issue } = await setup(env);
    const other = await env.services.projects.create(owner, { key: 'OPS', name: 'Ops' });
    const outside = await env.services.issues.create(owner, other.id, { title: 'Elsewhere' });
    const child = await issue('Child');
    await expect(
      env.services.relations.setParent(owner, child.id, { parentId: outside.id }),
    ).rejects.toThrow('A parent must be an issue in the same project.');
  });

  test('setting and removing a parent records it on both issues; a viewer may not', async () => {
    const env = t();
    const { owner, viewer, issue } = await setup(env);
    const epic = await issue('Epic');
    const child = await issue('Child');
    await expect(
      env.services.relations.setParent(viewer, child.id, { parentId: epic.id }),
    ).rejects.toThrow(ForbiddenError);
    await env.services.relations.setParent(owner, child.id, { parentId: epic.id });
    await env.services.relations.setParent(owner, child.id, { parentId: null });
    const events = await env.db
      .select({ issueId: issueEvents.issueId, payload: issueEvents.payload })
      .from(issueEvents)
      .where(eq(issueEvents.kind, 'issue.related'));
    expect(events.map((e) => [e.issueId === epic.id ? 'epic' : 'child', e.payload])).toEqual([
      ['child', { relation: 'parent', action: 'added', issue: { id: epic.id, key: 'TAIL-1' } }],
      ['epic', { relation: 'sub_issue', action: 'added', issue: { id: child.id, key: 'TAIL-2' } }],
      ['child', { relation: 'parent', action: 'removed', issue: { id: epic.id, key: 'TAIL-1' } }],
      [
        'epic',
        { relation: 'sub_issue', action: 'removed', issue: { id: child.id, key: 'TAIL-2' } },
      ],
    ]);
  });

  test('filters find sub-issues, epics, and blocked issues', async () => {
    const env = t();
    const { owner, project, issue } = await setup(env);
    const epic = await issue('Epic');
    const child = await issue('Child');
    const blocker = await issue('Blocker');
    await env.services.relations.setParent(owner, child.id, { parentId: epic.id });
    await env.services.relations.add(owner, epic.id, { side: 'blocked_by', issueId: blocker.id });
    const keys = async (input: object) =>
      (await env.services.issues.list(owner, project.id, input)).issues.map((i) => i.key);
    expect(await keys({ hasParent: true })).toEqual(['TAIL-2']);
    expect(await keys({ epic: true })).toEqual(['TAIL-1']);
    expect(await keys({ blocked: true })).toEqual(['TAIL-1']);
    expect((await env.services.issues.get(owner, epic.id)).blocked).toBe(true);
    await env.services.issues.update(owner, blocker.id, {
      version: blocker.version,
      status: 'Done',
    });
    expect(await keys({ blocked: true, state: undefined })).toEqual([]);
    expect((await env.services.issues.get(owner, epic.id)).blocked).toBe(false);
  });

  test('a synced child is pushed when its parent changes, and when its parent gets linked', async () => {
    const env = t();
    const { owner, project, issue } = await setup(env);
    const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/app');
    const epic = await issue('Epic');
    const child = await issue('Child');
    await env.db.insert(externalLinks).values({
      integrationId,
      kind: 'issue',
      issueId: child.id,
      externalId: '2',
      externalNumber: 2,
      externalUrl: 'https://github.com/acme/app/issues/2',
    });
    await env.jobs.boss.deleteAllJobs();
    await env.services.relations.setParent(owner, child.id, { parentId: epic.id });
    const pushes = async () =>
      (await env.jobs.boss.findJobs('sync.push-issue')).map((job) => job.data);
    expect(await pushes()).toEqual([{ issueId: child.id }]);

    await env.jobs.boss.deleteAllJobs();
    await env.db.transaction((tx) =>
      linkIssue(tx, env.jobs, epic.id, {
        integrationId,
        externalId: '1',
        externalNumber: 1,
        externalUrl: 'https://github.com/acme/app/issues/1',
        baseSnapshot: null,
        externalUpdatedAt: null,
      }),
    );
    expect(await pushes()).toEqual([{ issueId: child.id }]);
  });
});

describe.skipIf(!testDatabaseUrl)('relations', () => {
  const t = useTestDatabase();

  test('blocks reads as blocked by from the other end, and is removed from either', async () => {
    const env = t();
    const { owner, issue } = await setup(env);
    const a = await issue('A');
    const b = await issue('B');
    await env.services.relations.add(owner, a.id, { side: 'blocks', issueId: b.id });
    expect((await env.services.relations.forIssue(owner, a.id)).relations.blocks[0]?.key).toBe(
      'TAIL-2',
    );
    expect((await env.services.relations.forIssue(owner, b.id)).relations.blocked_by[0]?.key).toBe(
      'TAIL-1',
    );
    await env.services.relations.add(owner, b.id, { side: 'blocked_by', issueId: a.id });
    await env.services.relations.remove(owner, b.id, { side: 'blocked_by', issueId: a.id });
    expect((await env.services.relations.forIssue(owner, a.id)).relations.blocks).toEqual([]);
    await expect(
      env.services.relations.add(owner, a.id, { side: 'blocks', issueId: a.id }),
    ).rejects.toThrow(InvalidInputError);
  });

  test('relations cross projects only when the actor can read both', async () => {
    const env = t();
    const { owner, member, project, issue } = await setup(env);
    const ops = await env.services.projects.create(owner, { key: 'OPS', name: 'Ops' });
    const outside = await env.services.issues.create(owner, ops.id, { title: 'Ops work' });
    const mine = await issue('Mine');
    await expect(
      env.services.relations.add(member, mine.id, { side: 'blocked_by', issueId: outside.id }),
    ).rejects.toThrow(NotFoundError);

    await env.services.relations.add(owner, mine.id, { side: 'blocked_by', issueId: outside.id });
    const asOwner = await env.services.relations.forIssue(owner, mine.id);
    expect(asOwner.relations.blocked_by.map((i) => i.key)).toEqual(['OPS-1']);
    const asMember = await env.services.relations.forIssue(member, mine.id);
    expect(asMember.relations.blocked_by).toEqual([]);
    expect(asMember.hidden).toBe(1);
    expect((await env.services.issues.get(member, mine.id)).blocked).toBe(true);
    expect(
      (await env.services.issues.list(member, project.id, { blocked: true })).issues.length,
    ).toBe(1);
  });

  test('relating needs edit on the issue being edited, and read on the other', async () => {
    const env = t();
    const { owner, viewer, member, issue } = await setup(env);
    const a = await issue('A');
    const b = await issue('B');
    await expect(
      env.services.relations.add(viewer, a.id, { side: 'blocks', issueId: b.id }),
    ).rejects.toThrow(ForbiddenError);
    const ops = await env.services.projects.create(owner, { key: 'OPS', name: 'Ops' });
    await env.services.memberships.add(owner, ops.id, { email: member.email, role: 'viewer' });
    const theirs = await env.services.issues.create(owner, ops.id, { title: 'Ops' });
    await env.services.relations.add(member, a.id, { side: 'blocks', issueId: theirs.id });
    await expect(
      env.services.relations.add(member, theirs.id, { side: 'blocks', issueId: a.id }),
    ).rejects.toThrow(ForbiddenError);
  });

  test('marking a duplicate cancels it, and undoing restores the status it had', async () => {
    const env = t();
    const { owner, issue } = await setup(env);
    const original = await issue('Original');
    const copy = await issue('Copy');
    await env.services.issues.update(owner, copy.id, { version: copy.version, status: 'Todo' });

    await env.services.relations.add(owner, copy.id, {
      side: 'duplicate_of',
      issueId: original.id,
    });
    const closed = await env.services.issues.get(owner, copy.id);
    expect(closed.status.name).toBe('Canceled');
    expect(closed.closedAt).not.toBeNull();
    expect(
      (await env.services.relations.forIssue(owner, original.id)).relations.duplicated_by[0]?.key,
    ).toBe('TAIL-2');

    const third = await issue('Third');
    await expect(
      env.services.relations.add(owner, copy.id, { side: 'duplicate_of', issueId: third.id }),
    ).rejects.toThrow(/only one/);

    await env.services.relations.remove(owner, original.id, {
      side: 'duplicated_by',
      issueId: copy.id,
    });
    const restored = await env.services.issues.get(owner, copy.id);
    expect(restored.status.name).toBe('Todo');
    expect(restored.closedAt).toBeNull();
  });

  test('undoing a duplicate leaves an issue someone has since moved on', async () => {
    const env = t();
    const { owner, issue } = await setup(env);
    const original = await issue('Original');
    const copy = await issue('Copy');
    await env.services.relations.add(owner, copy.id, {
      side: 'duplicate_of',
      issueId: original.id,
    });
    const canceled = await env.services.issues.get(owner, copy.id);
    await env.services.issues.update(owner, copy.id, {
      version: canceled.version,
      status: 'Done',
    });
    await env.services.relations.remove(owner, copy.id, {
      side: 'duplicate_of',
      issueId: original.id,
    });
    expect((await env.services.issues.get(owner, copy.id)).status.name).toBe('Done');
  });

  test('a blocks relation pushes the blocked issue when it is synced', async () => {
    const env = t();
    const { owner, project, issue } = await setup(env);
    const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/app');
    const a = await issue('A');
    const b = await issue('B');
    await env.db.insert(externalLinks).values({
      integrationId,
      kind: 'issue',
      issueId: b.id,
      externalId: '2',
      externalNumber: 2,
      externalUrl: 'https://github.com/acme/app/issues/2',
    });
    await env.jobs.boss.deleteAllJobs();
    await env.services.relations.add(owner, a.id, { side: 'blocks', issueId: b.id });
    const jobs = await env.jobs.boss.findJobs('sync.push-issue');
    expect(jobs.map((job) => job.data)).toEqual([{ issueId: b.id }]);
  });
});

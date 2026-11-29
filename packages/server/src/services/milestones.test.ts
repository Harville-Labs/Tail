import { describe, expect, test } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { issueEvents } from '../db/schema/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError } from './errors.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const maintainer = await createUser(db, { name: 'Maintainer' });
  const member = await createUser(db, { name: 'Member' });
  const viewer = await createUser(db, { name: 'Viewer' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  for (const [user, role] of [
    [maintainer, 'maintainer'],
    [member, 'member'],
    [viewer, 'viewer'],
  ] as const) {
    await services.memberships.add(owner, project.id, { email: user.email, role });
  }
  return { owner, maintainer, member, viewer, project };
}

describe.skipIf(!testDatabaseUrl)('milestones', () => {
  const t = useTestDatabase();

  test('maintainers create, edit, and close milestones; members may only read them', async () => {
    const env = t();
    const { maintainer, member, project } = await setup(env);
    const m = env.services.milestones;
    await expect(m.create(member, project.id, { title: 'v1.0' })).rejects.toThrow(ForbiddenError);
    const v1 = await m.create(maintainer, project.id, {
      title: 'v1.0',
      description: 'First release',
      dueDate: '2026-12-15',
    });
    expect(v1).toMatchObject({ title: 'v1.0', dueDate: '2026-12-15', state: 'open' });
    await expect(m.update(member, v1.id, { state: 'closed' })).rejects.toThrow(ForbiddenError);
    expect(await m.update(maintainer, v1.id, { state: 'closed', dueDate: null })).toMatchObject({
      state: 'closed',
      dueDate: null,
    });
    expect((await m.list(member, project.id)).map((x) => x.title)).toEqual(['v1.0']);
    expect(await m.list(member, project.id, { state: 'open' })).toEqual([]);
  });

  test('titles are unique per project and due dates must be real dates', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const m = env.services.milestones;
    await m.create(owner, project.id, { title: 'v1.0' });
    await expect(m.create(owner, project.id, { title: 'v1.0' })).rejects.toThrow(ConflictError);
    await expect(
      m.create(owner, project.id, { title: 'v2', dueDate: '2026-02-30' }),
    ).rejects.toThrow(InvalidInputError);
    const other = await env.services.projects.create(owner, { key: 'OTHER', name: 'Other' });
    await m.create(owner, other.id, { title: 'v1.0' });
  });

  test('open milestones come first by due date, and progress counts closed issues and points', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const m = env.services.milestones;
    await m.create(owner, project.id, { title: 'Later', dueDate: '2027-03-01' });
    await m.create(owner, project.id, { title: 'Old', state: 'closed' });
    await m.create(owner, project.id, { title: 'Undated' });
    const soon = await m.create(owner, project.id, { title: 'Soon', dueDate: '2026-12-01' });
    const issues = env.services.issues;
    await issues.create(owner, project.id, { title: 'A', milestone: 'Soon', estimate: 3 });
    await issues.create(owner, project.id, {
      title: 'B',
      milestone: soon.id,
      estimate: 5,
      status: 'Done',
    });
    await issues.create(owner, project.id, { title: 'C', milestone: 'soon', status: 'Canceled' });

    const listed = await m.list(owner, project.id);
    expect(listed.map((x) => x.title)).toEqual(['Soon', 'Later', 'Undated', 'Old']);
    expect(listed[0]?.progress).toEqual({ total: 3, closed: 2, points: { total: 8, closed: 5 } });
    expect(listed[1]?.progress).toEqual({ total: 0, closed: 0, points: null });
  });

  test('deleting a milestone takes it off its issues and records why', async () => {
    const env = t();
    const { owner, member, project } = await setup(env);
    const v1 = await env.services.milestones.create(owner, project.id, { title: 'v1.0' });
    const issue = await env.services.issues.create(owner, project.id, {
      title: 'A',
      milestone: v1.id,
    });
    await expect(env.services.milestones.remove(member, v1.id)).rejects.toThrow(ForbiddenError);
    await env.services.milestones.remove(owner, v1.id);
    expect((await env.services.issues.get(owner, issue.id)).milestone).toBeNull();
    const [event] = await env.db
      .select()
      .from(issueEvents)
      .where(and(eq(issueEvents.issueId, issue.id), eq(issueEvents.kind, 'issue.updated')));
    expect(event?.payload).toEqual({
      changes: { milestone: { from: { id: v1.id, title: 'v1.0' }, to: null } },
    });
  });
});

describe.skipIf(!testDatabaseUrl)('issue planning fields', () => {
  const t = useTestDatabase();

  test('triagers set milestone, due date, and estimate, and each change is recorded', async () => {
    const env = t();
    const { owner, member, project } = await setup(env);
    await env.services.milestones.create(owner, project.id, { title: 'v1.0' });
    const issue = await env.services.issues.create(owner, project.id, { title: 'A' });
    const updated = await env.services.issues.update(member, issue.id, {
      version: issue.version,
      milestone: 'v1.0',
      dueDate: '2026-12-01',
      estimate: 0,
    });
    expect(updated).toMatchObject({ dueDate: '2026-12-01', estimate: 0 });
    expect(updated.milestone?.title).toBe('v1.0');
    const events = await env.services.events.list(owner, issue.id);
    expect(events.at(-1)?.payload).toEqual({
      changes: {
        milestone: { from: null, to: { id: updated.milestone?.id, title: 'v1.0' } },
        dueDate: { from: null, to: '2026-12-01' },
        estimate: { from: null, to: 0 },
      },
    });
  });

  test('reporters and viewers may not set planning fields', async () => {
    const env = t();
    const { owner, viewer, project } = await setup(env);
    const reporter = await createUser(env.db, { name: 'Reporter' });
    await env.services.memberships.add(owner, project.id, {
      email: reporter.email,
      role: 'reporter',
    });
    await expect(
      env.services.issues.create(reporter, project.id, { title: 'A', dueDate: '2026-12-01' }),
    ).rejects.toThrow(ForbiddenError);
    const issue = await env.services.issues.create(owner, project.id, { title: 'A' });
    await expect(
      env.services.issues.update(viewer, issue.id, { version: issue.version, estimate: 3 }),
    ).rejects.toThrow(ForbiddenError);
  });

  test('due dates must be calendar dates, estimates whole and not negative, milestones real', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const create = (input: Record<string, unknown>) =>
      env.services.issues.create(owner, project.id, { title: 'A', ...input });
    await expect(create({ dueDate: '2026-13-01' })).rejects.toThrow(InvalidInputError);
    await expect(create({ dueDate: '1 Dec 2026' })).rejects.toThrow(InvalidInputError);
    await expect(create({ estimate: -1 })).rejects.toThrow(InvalidInputError);
    await expect(create({ estimate: 1.5 })).rejects.toThrow(InvalidInputError);
    await expect(create({ milestone: 'nope' })).rejects.toThrow(InvalidInputError);
  });

  test('lists filter by milestone and due date, and sort by due date with offset paging', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await env.services.milestones.create(owner, project.id, { title: 'v1.0' });
    const make = (title: string, input: Record<string, unknown>) =>
      env.services.issues.create(owner, project.id, { title, ...input });
    await make('overdue', { dueDate: '2026-11-20', milestone: 'v1.0' });
    await make('soon', { dueDate: '2026-12-02' });
    await make('later', { dueDate: '2026-12-20' });
    await make('closed overdue', { dueDate: '2026-11-01', status: 'Done' });
    await make('undated', {});
    const titles = async (input: Record<string, unknown>) =>
      (
        await env.services.issues.list(owner, project.id, { today: '2026-11-29', ...input })
      ).issues.map((i) => i.title);
    expect(await titles({ due: 'overdue' })).toEqual(['overdue']);
    expect(await titles({ due: 'soon' })).toEqual(['soon']);
    expect(await titles({ due: 'none' })).toEqual(['undated']);
    expect(await titles({ milestone: 'v1.0' })).toEqual(['overdue']);
    expect((await titles({ milestone: null })).length).toBe(4);
    expect(await titles({ sort: 'due' })).toEqual([
      'closed overdue',
      'overdue',
      'soon',
      'later',
      'undated',
    ]);
    const first = await env.services.issues.list(owner, project.id, { sort: 'due', limit: 2 });
    expect(first.nextCursor).toBe(2);
    const second = await env.services.issues.list(owner, project.id, {
      sort: 'due',
      limit: 2,
      cursor: 2,
    });
    expect(second.issues.map((i) => i.title)).toEqual(['soon', 'later']);
  });
});

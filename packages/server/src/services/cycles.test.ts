import { describe, expect, test } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { cycles, issueEvents } from '../db/schema/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ForbiddenError, InvalidInputError } from './errors.ts';
import { createServices } from './index.ts';

/** Services whose clock reads `clock.now`, so a test can move time forward. */
function clocked(env: TestDb, start: string) {
  const clock = { now: new Date(`${start}T12:00:00Z`) };
  const services = createServices({ ...env, now: () => clock.now });
  const at = (date: string) => {
    clock.now = new Date(`${date}T00:07:00Z`);
  };
  return { services, at, clock };
}

async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const maintainer = await createUser(env.db, { name: 'Maintainer' });
  const member = await createUser(env.db, { name: 'Member' });
  const reporter = await createUser(env.db, { name: 'Reporter' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  for (const [user, role] of [
    [maintainer, 'maintainer'],
    [member, 'member'],
    [reporter, 'reporter'],
  ] as const) {
    await env.services.memberships.add(owner, project.id, { email: user.email, role });
  }
  return { owner, maintainer, member, reporter, project };
}

// 2026-11-29 is a Sunday. With the defaults, cycle 1 runs Monday 2026-11-23 to 2026-12-06.
const SUNDAY = '2026-11-29';

describe.skipIf(!testDatabaseUrl)('cycles', () => {
  const t = useTestDatabase();

  test('only maintainers and owners change cycle settings; members may read them', async () => {
    const env = t();
    const { maintainer, member, project } = await setup(env);
    const { services } = clocked(env, SUNDAY);
    await expect(
      services.cycles.updateSettings(member, project.id, { enabled: true }),
    ).rejects.toThrow(ForbiddenError);
    expect((await services.cycles.settings(member, project.id)).enabled).toBe(false);
    const saved = await services.cycles.updateSettings(maintainer, project.id, {
      enabled: true,
      lengthWeeks: 1,
    });
    expect(saved).toEqual({
      enabled: true,
      lengthWeeks: 1,
      startWeekday: 1,
      upcoming: 2,
      cooldownDays: 0,
    });
    await expect(
      services.cycles.updateSettings(maintainer, project.id, { lengthWeeks: 6 }),
    ).rejects.toThrow(InvalidInputError);
  });

  test('turning cycles on creates the current and upcoming cycles; reruns create nothing', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { services } = clocked(env, SUNDAY);
    await services.cycles.updateSettings(owner, project.id, { enabled: true });
    await services.cycles.tick();
    await services.cycles.tick();
    const list = await services.cycles.list(owner, project.id);
    expect(
      list.map(({ number, startDate, endDate, state }) => [number, startDate, endDate, state]),
    ).toEqual([
      [1, '2026-11-23', '2026-12-06', 'current'],
      [2, '2026-12-07', '2026-12-20', 'upcoming'],
      [3, '2026-12-21', '2027-01-03', 'upcoming'],
    ]);
    expect(list[0]?.daysLeft).toBe(8);
    expect((await services.cycles.find(owner, project.id, 'current')).number).toBe(1);
  });

  test('projects with cycles off get none from the daily job', async () => {
    const env = t();
    const { project, owner } = await setup(env);
    const { services } = clocked(env, SUNDAY);
    await services.cycles.tick();
    expect(await services.cycles.list(owner, project.id)).toEqual([]);
    await expect(
      services.issues.create(owner, project.id, { title: 'A', cycle: 'current' }),
    ).rejects.toThrow('Cycles are off in this project');
  });

  test('members put issues in the current or an upcoming cycle; reporters may not', async () => {
    const env = t();
    const { owner, member, reporter, project } = await setup(env);
    const { services } = clocked(env, SUNDAY);
    await services.cycles.updateSettings(owner, project.id, { enabled: true });
    const issue = await services.issues.create(member, project.id, {
      title: 'A',
      cycle: 'current',
    });
    expect(issue.cycle).toMatchObject({ number: 1, startDate: '2026-11-23' });
    await expect(
      services.issues.create(reporter, project.id, { title: 'B', cycle: 'current' }),
    ).rejects.toThrow(ForbiddenError);

    const moved = await services.issues.update(member, issue.id, { version: 1, cycle: '2' });
    expect(moved.cycle?.number).toBe(2);
    const [event] = await env.db
      .select({ payload: issueEvents.payload })
      .from(issueEvents)
      .where(and(eq(issueEvents.issueId, issue.id), eq(issueEvents.kind, 'issue.updated')));
    expect(event?.payload).toMatchObject({
      changes: { cycle: { from: { number: 1, name: '' }, to: { number: 2, name: '' } } },
    });
    const removed = await services.issues.update(member, issue.id, { version: 2, cycle: null });
    expect(removed.cycle).toBeNull();
    await expect(
      services.issues.update(member, issue.id, { version: 3, cycle: 9 }),
    ).rejects.toThrow('No cycle 9 in this project. Open cycles: Cycle 1, Cycle 2, Cycle 3.');
  });

  test('the cycle filter finds the current cycle, a numbered one, and issues in none', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { services, at } = clocked(env, SUNDAY);
    await services.cycles.updateSettings(owner, project.id, { enabled: true });
    await services.issues.create(owner, project.id, { title: 'Now', cycle: 'current' });
    await services.issues.create(owner, project.id, { title: 'Next', cycle: 2 });
    await services.issues.create(owner, project.id, { title: 'Loose' });
    const titles = async (cycle: string | number | null) =>
      (await services.issues.list(owner, project.id, { cycle })).issues.map((i) => i.title);
    expect(await titles('current')).toEqual(['Now']);
    expect(await titles(2)).toEqual(['Next']);
    expect(await titles(null)).toEqual(['Loose']);
    at('2026-12-07');
    expect(await titles('current')).toEqual(['Next']);
  });

  test('when a cycle ends its open issues move on and it keeps its stats, once', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { services, at } = clocked(env, SUNDAY);
    await services.cycles.updateSettings(owner, project.id, { enabled: true });
    const statuses = await services.statuses.list(owner, project.id);
    const status = (category: string) => statuses.find((s) => s.category === category)?.id;
    const issues = services.issues;
    const planned = await issues.create(owner, project.id, {
      title: 'Planned',
      cycle: 2,
      estimate: 3,
    });
    const started = await issues.create(owner, project.id, {
      title: 'Started',
      cycle: 2,
      estimate: 2,
    });
    const dropped = await issues.create(owner, project.id, {
      title: 'Dropped',
      cycle: 2,
      estimate: 1,
    });

    at('2026-12-07');
    await services.cycles.tick();
    const late = await issues.create(owner, project.id, { title: 'Late', cycle: 'current' });
    const canceled = await issues.create(owner, project.id, {
      title: 'Canceled',
      cycle: 'current',
      estimate: 5,
    });
    await issues.update(owner, planned.id, { version: 1, status: status('completed') });
    await issues.update(owner, started.id, { version: 1, status: status('started') });
    await issues.update(owner, dropped.id, { version: 1, cycle: null });
    await issues.update(owner, canceled.id, { version: 1, status: status('canceled') });

    at('2026-12-21');
    await services.cycles.tick();
    await services.cycles.tick();
    const [, ended, next] = await services.cycles.list(owner, project.id);
    expect(ended).toMatchObject({ number: 2, state: 'past' });
    expect(ended?.stats).toEqual({
      scopeAtStart: { issues: 3, points: 6 },
      added: { issues: 2, points: 5 },
      completed: { issues: 1, points: 3 },
      carriedOver: { issues: 2, points: 2 },
    });
    expect(next).toMatchObject({ number: 3, state: 'current' });

    const cycleOf = async (id: typeof planned.id) => (await issues.get(owner, id)).cycle?.number;
    expect(await cycleOf(planned.id)).toBe(2);
    expect(await cycleOf(canceled.id)).toBe(2);
    expect(await cycleOf(started.id)).toBe(3);
    expect(await cycleOf(late.id)).toBe(3);
    expect(await cycleOf(dropped.id)).toBeUndefined();

    const rollovers = await env.db
      .select({ actor: issueEvents.actor, payload: issueEvents.payload })
      .from(issueEvents)
      .where(and(eq(issueEvents.issueId, started.id), eq(issueEvents.kind, 'issue.updated')));
    const rollover = rollovers.filter((e) => e.actor.kind === 'system');
    expect(rollover).toEqual([
      {
        actor: { kind: 'system' },
        payload: {
          changes: {
            cycle: {
              from: expect.objectContaining({ number: 2 }),
              to: expect.objectContaining({ number: 3 }),
            },
          },
          reason: { cycleEnded: true },
        },
      },
    ]);
    await expect(issues.update(owner, planned.id, { version: 2, cycle: 2 })).resolves.toMatchObject(
      { cycle: { number: 2 } },
    );
    await expect(issues.update(owner, dropped.id, { version: 2, cycle: 2 })).rejects.toThrow(
      'Cycle 2 has ended',
    );
  });

  test('carried-over issues count in the next cycle scope at start', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { services, at } = clocked(env, SUNDAY);
    await services.cycles.updateSettings(owner, project.id, { enabled: true, lengthWeeks: 1 });
    await services.issues.create(owner, project.id, { title: 'Open', cycle: 'current' });
    at('2026-11-30');
    await services.cycles.tick();
    at('2026-12-07');
    await services.cycles.tick();
    const [, second] = await services.cycles.list(owner, project.id);
    expect(second?.stats).toMatchObject({
      scopeAtStart: { issues: 1, points: null },
      carriedOver: { issues: 1, points: null },
    });
  });

  test('each run keeps the day scope and completed counts, and the end day keeps the final ones', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { services, at } = clocked(env, SUNDAY);
    await services.cycles.updateSettings(owner, project.id, { enabled: true, lengthWeeks: 1 });
    const done = (await services.statuses.list(owner, project.id)).find(
      (s) => s.category === 'completed',
    );
    const a = await services.issues.create(owner, project.id, {
      title: 'A',
      cycle: 'current',
      estimate: 2,
    });
    await services.cycles.tick();
    await services.cycles.tick();
    await services.issues.update(owner, a.id, { version: 1, status: done?.id });
    await services.issues.create(owner, project.id, { title: 'B', cycle: 'current' });
    at('2026-11-30');
    await services.cycles.tick();
    const [first] = await services.cycles.list(owner, project.id);
    expect(first?.days).toEqual([
      {
        date: SUNDAY,
        scope: { issues: 2, points: 2 },
        completed: { issues: 1, points: 2 },
      },
    ]);
  });

  test('cycle names are for maintainers to set', async () => {
    const env = t();
    const { owner, member, project } = await setup(env);
    const { services } = clocked(env, SUNDAY);
    await services.cycles.updateSettings(owner, project.id, { enabled: true });
    const [first] = await env.db.select().from(cycles).where(eq(cycles.number, 1));
    if (!first) throw new Error('no cycle 1');
    await expect(services.cycles.update(member, first.id, { name: 'Launch' })).rejects.toThrow(
      ForbiddenError,
    );
    expect(await services.cycles.update(owner, first.id, { name: 'Launch' })).toMatchObject({
      name: 'Launch',
    });
  });
});

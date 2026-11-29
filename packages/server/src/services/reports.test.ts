import { describe, expect, test } from 'bun:test';
import type { ReportName } from '@tail/domain';
import { seedReportHistory } from '../report-history.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { InvalidInputError, NotFoundError } from './errors.ts';
import { createServices } from './index.ts';

// 2026-11-02 is a Monday; the script ends on Wednesday 2026-11-18 at noon.
const START = '2026-11-02';

async function seeded(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const viewer = await createUser(env.db, { name: 'Viewer' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await env.services.memberships.add(owner, project.id, { email: viewer.email, role: 'viewer' });
  const { now } = await seedReportHistory(env, owner, project.id, START);
  const services = createServices({ ...env, now: () => now });
  const report = <K extends ReportName>(name: K, params: object = {}) =>
    services.reports.get(viewer, project.id, name, params);
  return { owner, viewer, project, services, report };
}

describe.skipIf(!testDatabaseUrl)('reports over a scripted history', () => {
  const t = useTestDatabase();

  test('burndown shows a past cycle’s daily counts, ideal line, and how it ended', async () => {
    const { report } = await seeded(t());
    const cycle = await report('burndown', { cycle: 1 });
    expect(cycle.cycle).toMatchObject({ number: 1, startDate: '2026-11-02', state: 'past' });
    expect(cycle.days.map((d) => [d.date, d.scope, d.completed, d.remaining, d.ideal])).toEqual([
      ['2026-11-02', 3, 0, 3, 3],
      ['2026-11-03', 3, 0, 3, 2.5],
      ['2026-11-04', 3, 1, 2, 2],
      ['2026-11-05', 3, 1, 2, 1.5],
      ['2026-11-06', 3, 1, 2, 1],
      ['2026-11-07', 3, 1, 2, 0.5],
      ['2026-11-08', 3, 1, 2, 0],
    ]);
    expect(cycle.stats?.carriedOver).toEqual({ issues: 2, points: 7 });
    expect(cycle.summary).toBe(
      'Cycle 1 finished 1 of 3 issues (33%); 2 carried over; median cycle time 1 day.',
    );
    expect(cycle.units).toMatchObject({ remaining: 'issues', ideal: 'issues' });

    const points = await report('burndown', { cycle: 1, unit: 'points' });
    expect(points.pointsAvailable).toBe(true);
    expect(points.days[0]).toMatchObject({ scope: 10, completed: 0, ideal: 10 });
    expect(points.days.at(-1)).toMatchObject({ scope: 10, completed: 3, remaining: 7 });
  });

  test('burndown defaults to the running cycle', async () => {
    const { report } = await seeded(t());
    const current = await report('burndown');
    expect(current.cycle).toMatchObject({ number: 3, state: 'current', daysLeft: 5 });
    expect(current.days.map((d) => d.remaining)).toEqual([0, 0, 0, null, null, null, null]);
    expect(current.summary).toStartWith('Cycle 3 has 5 days left: 1 of 1 issue (100%) completed');
  });

  test('a running cycle’s burndown counts today from the issues in it now', async () => {
    const { owner, project, services, report } = await seeded(t());
    const before = await report('burndown');
    const [cycle] = await services.cycles.list(owner, project.id, { state: 'current' });
    if (!cycle) throw new Error('The scripted history has no current cycle.');
    await services.issues.create(owner, project.id, { title: 'Late addition', cycle: 'current' });
    const after = await report('burndown');
    const today = (days: typeof after.days) => days.filter((d) => d.scope !== null).at(-1);
    expect(today(after.days)?.scope).toBe((today(before.days)?.scope ?? 0) + 1);
    expect(after.summary).toStartWith('Cycle 3 has 5 days left: 1 of 2 issues (50%) completed');
  });

  test('milestone progress reads the milestone’s issues from their history', async () => {
    const { report } = await seeded(t());
    const launch = await report('milestone');
    expect(launch.milestone).toMatchObject({
      title: 'Launch',
      dueDate: '2026-11-20',
      createdOn: '2026-11-02',
    });
    const byDate = Object.fromEntries(launch.days.map((d) => [d.date, [d.scope, d.done]]));
    expect(byDate['2026-11-02']).toEqual([2, 0]);
    expect(byDate['2026-11-04']).toEqual([2, 1]);
    expect(byDate['2026-11-12']).toEqual([2, 2]);
    expect(byDate['2026-11-19']).toEqual([null, null]);
    expect(launch.days.at(-1)?.date).toBe('2026-11-20');
    const points = await report('milestone', { milestone: 'launch', unit: 'points' });
    expect(points.days.find((d) => d.date === '2026-11-04')).toMatchObject({ scope: 8, done: 3 });
  });

  test('throughput counts completions per week by type, and filters narrow it', async () => {
    const { report } = await seeded(t());
    const range = { from: START, to: '2026-11-18' };
    const all = await report('throughput', range);
    expect(all.weeks.map((w) => [w.week, w.total, w.bug, w.feature, w.task])).toEqual([
      ['2026-11-02', 1, 1, 0, 0],
      ['2026-11-09', 2, 0, 1, 1],
      ['2026-11-16', 1, 1, 0, 0],
    ]);
    const bugs = await report('throughput', { ...range, type: 'bug' });
    expect(bugs.weeks.map((w) => w.total)).toEqual([1, 0, 1]);
    expect(bugs.filters).toEqual({ label: null, type: 'bug', assignee: null });
    const ui = await report('throughput', { ...range, label: 'ui' });
    expect(ui.weeks.map((w) => w.total)).toEqual([0, 1, 0]);
  });

  test('cycle time and lead time come from status changes by category', async () => {
    const { report } = await seeded(t());
    const times = await report('cycle-time', {
      from: START,
      to: '2026-11-18',
    });
    expect(times.lead).toMatchObject({ count: 4, median: 7, p85: 9.1 });
    expect(times.cycle).toMatchObject({ count: 3, median: 2, p85: 4.1 });
    expect(times.cycle.weeks.map((w) => [w.week, w.count, w.median])).toEqual([
      ['2026-11-02', 1, 1],
      ['2026-11-09', 2, 3.5],
      ['2026-11-16', 0, null],
    ]);
    expect(times.units).toMatchObject({ median: 'days', count: 'issues' });
  });

  test('cumulative flow counts issues per category at the end of each day', async () => {
    const { report } = await seeded(t());
    const flow = await report('flow', { from: START, to: '2026-11-18' });
    const day = (date: string) => flow.days.find((d) => d.date === date);
    expect(day('2026-11-02')).toMatchObject({ triage: 4, started: 0, completed: 0 });
    expect(day('2026-11-06')).toMatchObject({ backlog: 1, unstarted: 1, review: 1, completed: 1 });
    expect(day('2026-11-18')).toMatchObject({ triage: 1, backlog: 1, completed: 4 });
  });

  test('intake counts feedback per week and how long issues waited in triage', async () => {
    const { report } = await seeded(t());
    const feed = await report('intake', { from: START, to: '2026-11-18' });
    expect(feed.weeks).toEqual([
      { week: '2026-11-02', received: 1, triaged: 4, medianWaitDays: 1.48 },
      { week: '2026-11-09', received: 1, triaged: 0, medianWaitDays: null },
      { week: '2026-11-16', received: 0, triaged: 1, medianWaitDays: 6 },
    ]);
    expect(feed.waitingNow).toBe(1);
    expect(feed.medianWaitDays).toBe(1.96);
    expect(feed.summary).toBe(
      '2 feedback reports arrived through intake from Nov 2, 2026 to Nov 18, 2026; issues waited a median of 2 days before leaving triage. 1 issue is waiting in triage now.',
    );
  });

  test('reading a report needs issue.read, and bad input says what to fix', async () => {
    const env = t();
    const { project, services, report } = await seeded(env);
    const stranger = await createUser(env.db, { name: 'Stranger' });
    await expect(services.reports.get(stranger, project.id, 'flow')).rejects.toThrow(NotFoundError);
    await expect(report('burndown', { label: 'ui' })).rejects.toThrow(InvalidInputError);
    await expect(report('burndown', { cycle: 9 })).rejects.toThrow('No cycle 9 in this project.');
    await expect(report('flow', { from: '2026-11-02', to: '2026-11-01' })).rejects.toThrow(
      '`from` must be on or before `to`.',
    );
    await expect(report('flow', { type: 'chore' })).rejects.toThrow(InvalidInputError);
    const empty = await services.projects.create(stranger, { key: 'EMPTY', name: 'Empty' });
    await expect(services.reports.get(stranger, empty.id, 'burndown')).rejects.toThrow(
      'Cycles are off in this project. A maintainer can turn them on in Settings → Cycles.',
    );
    await expect(services.reports.get(stranger, empty.id, 'milestone')).rejects.toThrow(
      'This project has no milestones.',
    );
  });
});

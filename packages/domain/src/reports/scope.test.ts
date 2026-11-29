import { describe, expect, test } from 'bun:test';
import type { CycleDay } from '../cycles.ts';
import { facts, journey } from './fixtures.ts';
import { historyOf } from './history.ts';
import { burndownDays, cycleHasPoints, milestoneDays } from './scope.ts';

const day = (
  date: string,
  scope: [number, number | null],
  completed: [number, number | null],
): CycleDay => ({
  date,
  scope: { issues: scope[0], points: scope[1] },
  completed: { issues: completed[0], points: completed[1] },
});

const cycle = { startDate: '2026-11-02', endDate: '2026-11-06' };

describe('burndownDays', () => {
  const recorded = [
    day('2026-11-02', [8, 20], [0, 0]),
    day('2026-11-03', [8, 20], [2, 5]),
    day('2026-11-05', [10, 26], [5, 12]),
  ];

  test('lists every day, with remaining scope where the job recorded one', () => {
    const days = burndownDays(cycle, recorded, 'issues');
    expect(days.map((d) => [d.date, d.scope, d.completed, d.remaining])).toEqual([
      ['2026-11-02', 8, 0, 8],
      ['2026-11-03', 8, 2, 6],
      ['2026-11-04', null, null, null],
      ['2026-11-05', 10, 5, 5],
      ['2026-11-06', null, null, null],
    ]);
  });

  test('the ideal line falls evenly from the starting scope to zero on the last day', () => {
    expect(burndownDays(cycle, recorded, 'issues').map((d) => d.ideal)).toEqual([8, 6, 4, 2, 0]);
    expect(burndownDays(cycle, recorded, 'points').map((d) => d.ideal)).toEqual([20, 15, 10, 5, 0]);
  });

  test('points read the estimate totals', () => {
    const days = burndownDays(cycle, recorded, 'points');
    expect(days[3]).toMatchObject({ scope: 26, completed: 12, remaining: 14 });
  });

  test('the ideal line starts from the first recorded day when the cycle began unrecorded', () => {
    const late = burndownDays(cycle, [day('2026-11-04', [6, null], [1, null])], 'issues');
    expect(late.map((d) => d.ideal)).toEqual([6, 4.5, 3, 1.5, 0]);
  });

  test('a cycle with no recorded days has no ideal line', () => {
    expect(burndownDays(cycle, [], 'issues').every((d) => d.ideal === null)).toBe(true);
  });

  test('points are null when no issue has an estimate', () => {
    const none = [day('2026-11-02', [3, null], [0, null])];
    expect(burndownDays(cycle, none, 'points')[0]).toMatchObject({
      scope: null,
      remaining: null,
      ideal: null,
    });
    expect(cycleHasPoints(none)).toBe(false);
    expect(cycleHasPoints(recorded)).toBe(true);
  });
});

describe('milestoneDays', () => {
  const range = { from: '2026-11-02', to: '2026-11-07' };
  const joined = (iso: string) => ({
    at: new Date(iso),
    changes: { milestone: { from: null, to: { id: 'm1', title: 'Launch' } } },
  });
  const histories = [
    // In the milestone from creation, closed on the 4th.
    journey('2026-11-02T10:00:00Z', [['2026-11-04T10:00:00Z', 'completed']], {
      milestoneId: 'm1',
      estimate: 3,
    }),
    // Joins on the 3rd, canceled on the 5th.
    historyOf(
      facts({
        createdAt: new Date('2026-11-01T00:00:00Z'),
        category: 'canceled',
        milestoneId: 'm1',
        estimate: 5,
        events: [
          joined('2026-11-03T10:00:00Z'),
          {
            at: new Date('2026-11-05T10:00:00Z'),
            changes: { status: { from: 'backlog', to: 'canceled' } },
          },
        ],
      }),
    ),
    // In another milestone.
    journey('2026-11-02T10:00:00Z', [], { milestoneId: 'm2' }),
    // Leaves the milestone on the 5th.
    historyOf(
      facts({
        createdAt: new Date('2026-11-02T00:00:00Z'),
        milestoneId: null,
        events: [
          {
            at: new Date('2026-11-05T00:00:00Z'),
            changes: { milestone: { from: { id: 'm1', title: 'Launch' }, to: null } },
          },
        ],
      }),
    ),
  ];

  test('counts the milestone’s issues and the closed ones at the end of each day', () => {
    const days = milestoneDays(histories, 'm1', range, '2026-11-06', 'issues');
    expect(days.map((d) => [d.date, d.scope, d.done])).toEqual([
      ['2026-11-02', 2, 0],
      ['2026-11-03', 3, 0],
      ['2026-11-04', 3, 1],
      ['2026-11-05', 2, 2],
      ['2026-11-06', 2, 2],
      ['2026-11-07', null, null],
    ]);
  });

  test('points sum the estimates, and are null on days with none', () => {
    const days = milestoneDays(histories, 'm1', range, '2026-11-06', 'points');
    expect(days.map((d) => [d.scope, d.done])).toEqual([
      [3, 0],
      [8, 0],
      [8, 3],
      [8, 8],
      [8, 8],
      [null, null],
    ]);
    const plain = [journey('2026-11-02T10:00:00Z', [], { milestoneId: 'm1' })];
    const unestimated = milestoneDays(plain, 'm1', range, '2026-11-06', 'points');
    expect(unestimated[0]).toEqual({ date: '2026-11-02', scope: null, done: null });
  });
});

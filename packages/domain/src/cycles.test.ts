import { describe, expect, test } from 'bun:test';
import {
  type CycleDates,
  CycleRefInput,
  type CycleSettings,
  CycleSettingsFields,
  currentCycle,
  cycleLabel,
  cycleState,
  cycleStats,
  DEFAULT_CYCLE_SETTINGS,
  daysLeft,
  dayTally,
  nextCycle,
  planCycles,
  tallyByCategory,
  utcToday,
  weekdayOnOrAfter,
  weekdayOnOrBefore,
} from './cycles.ts';

const ON: CycleSettings = { ...DEFAULT_CYCLE_SETTINGS, enabled: true };
// 2026-11-29 is a Sunday; 2026-11-30 is a Monday.
const SUNDAY = '2026-11-29';

describe('weekdays', () => {
  test('find the start weekday on or before and on or after a date', () => {
    expect(weekdayOnOrBefore(SUNDAY, 1)).toBe('2026-11-23');
    expect(weekdayOnOrBefore(SUNDAY, 7)).toBe(SUNDAY);
    expect(weekdayOnOrAfter(SUNDAY, 1)).toBe('2026-11-30');
    expect(weekdayOnOrAfter('2026-11-30', 1)).toBe('2026-11-30');
    expect(weekdayOnOrAfter(SUNDAY, 3)).toBe('2026-12-02');
  });

  test('cross a month and a leap day by calendar date', () => {
    expect(weekdayOnOrBefore('2028-03-01', 1)).toBe('2028-02-28');
    expect(weekdayOnOrAfter('2028-02-28', 3)).toBe('2028-03-01');
  });
});

describe('utcToday', () => {
  test('is the UTC calendar date, whatever the local zone says', () => {
    expect(utcToday(new Date('2026-11-29T23:30:00-05:00'))).toBe('2026-11-30');
    expect(utcToday(new Date('2026-11-30T00:30:00+02:00'))).toBe(SUNDAY);
  });
});

describe('nextCycle', () => {
  test('the first cycle starts on the start weekday on or before today, so it is current', () => {
    expect(nextCycle(ON, undefined, SUNDAY)).toEqual({
      number: 1,
      startDate: '2026-11-23',
      endDate: '2026-12-06',
    });
  });

  test('the length is whole weeks, ending the day before the weekday comes round again', () => {
    const one = nextCycle({ ...ON, lengthWeeks: 1, startWeekday: 4 }, undefined, SUNDAY);
    expect(one).toEqual({ number: 1, startDate: '2026-11-26', endDate: '2026-12-02' });
    const four = nextCycle({ ...ON, lengthWeeks: 4 }, undefined, SUNDAY);
    expect(four.endDate).toBe('2026-12-20');
  });

  test('back to back cycles start the day after the last one ends', () => {
    const last = { number: 1, startDate: '2026-11-23', endDate: '2026-12-06' };
    expect(nextCycle(ON, last, SUNDAY)).toEqual({
      number: 2,
      startDate: '2026-12-07',
      endDate: '2026-12-20',
    });
  });

  test('a cooldown leaves a gap, rounded up to the start weekday', () => {
    const last = { number: 1, startDate: '2026-11-23', endDate: '2026-12-06' };
    expect(nextCycle({ ...ON, cooldownDays: 7 }, last, SUNDAY).startDate).toBe('2026-12-14');
    expect(nextCycle({ ...ON, cooldownDays: 3 }, last, SUNDAY).startDate).toBe('2026-12-14');
    const fridays = { ...ON, lengthWeeks: 1, startWeekday: 5 as const, cooldownDays: 2 };
    const week = { number: 4, startDate: '2026-11-27', endDate: '2026-12-03' };
    expect(nextCycle(fridays, week, SUNDAY)).toEqual({
      number: 5,
      startDate: '2026-12-11',
      endDate: '2026-12-17',
    });
  });

  test('after a long gap the next cycle starts at today instead of filling in the past', () => {
    const old = { number: 7, startDate: '2026-01-05', endDate: '2026-01-18' };
    expect(nextCycle(ON, old, SUNDAY)).toEqual({
      number: 8,
      startDate: '2026-11-23',
      endDate: '2026-12-06',
    });
  });
});

describe('planCycles', () => {
  test('creates the current cycle and the upcoming ones ahead', () => {
    expect(planCycles(ON, [], SUNDAY)).toEqual([
      { number: 1, startDate: '2026-11-23', endDate: '2026-12-06' },
      { number: 2, startDate: '2026-12-07', endDate: '2026-12-20' },
      { number: 3, startDate: '2026-12-21', endDate: '2027-01-03' },
    ]);
  });

  test('plans nothing more when run again on what it planned', () => {
    const first = planCycles(ON, [], SUNDAY);
    expect(planCycles(ON, first, SUNDAY)).toEqual([]);
  });

  test('tops up one cycle as each one starts', () => {
    const first = planCycles(ON, [], SUNDAY);
    expect(planCycles(ON, first, '2026-12-07')).toEqual([
      { number: 4, startDate: '2027-01-04', endDate: '2027-01-17' },
    ]);
  });

  test('during a cooldown there is no current cycle and none is made for it', () => {
    const settings = { ...ON, cooldownDays: 7, upcoming: 1 };
    const cycles: CycleDates[] = [
      { number: 1, startDate: '2026-11-09', endDate: '2026-11-22' },
      { number: 2, startDate: '2026-11-30', endDate: '2026-12-13' },
    ];
    expect(planCycles(settings, cycles, SUNDAY)).toEqual([]);
    expect(currentCycle(cycles, SUNDAY)).toBeUndefined();
  });

  test('plans nothing while cycles are off', () => {
    expect(planCycles(DEFAULT_CYCLE_SETTINGS, [], SUNDAY)).toEqual([]);
  });
});

describe('the current cycle', () => {
  const cycles = planCycles(ON, [], SUNDAY);

  test('is the one whose dates contain today, first and last days included', () => {
    expect(currentCycle(cycles, '2026-11-23')?.number).toBe(1);
    expect(currentCycle(cycles, '2026-12-06')?.number).toBe(1);
    expect(currentCycle(cycles, '2026-12-07')?.number).toBe(2);
  });

  test('cycles before it are past and after it upcoming', () => {
    const [first, second] = cycles;
    if (!first || !second) throw new Error('planned too few cycles');
    expect(cycleState(first, '2026-12-07')).toBe('past');
    expect(cycleState(second, '2026-12-07')).toBe('current');
    expect(cycleState(second, SUNDAY)).toBe('upcoming');
  });

  test('days left counts today and the last day', () => {
    expect(daysLeft({ endDate: '2026-12-06' }, '2026-12-06')).toBe(1);
    expect(daysLeft({ endDate: '2026-12-06' }, SUNDAY)).toBe(8);
    expect(daysLeft({ endDate: '2026-12-06' }, '2026-12-08')).toBe(0);
  });

  test('a cycle spanning a US daylight saving change is still whole days', () => {
    const march = nextCycle({ ...ON, lengthWeeks: 1 }, undefined, '2027-03-14');
    expect(march).toEqual({ number: 1, startDate: '2027-03-08', endDate: '2027-03-14' });
    expect(daysLeft(march, '2027-03-08')).toBe(7);
  });
});

describe('cycleStats', () => {
  test('counts scope at start, added, completed, and carried over, with points', () => {
    const stats = cycleStats(
      [
        { issueId: 'a', category: 'completed', estimate: 3, atStart: true },
        { issueId: 'b', category: 'started', estimate: 2, atStart: true },
        { issueId: 'c', category: 'unstarted', estimate: null, atStart: false },
        { issueId: 'd', category: 'canceled', estimate: 1, atStart: false },
      ],
      [{ estimate: 3 }, { estimate: 2 }, { estimate: 5 }],
    );
    expect(stats).toEqual({
      scopeAtStart: { issues: 3, points: 10 },
      added: { issues: 2, points: 1 },
      completed: { issues: 1, points: 3 },
      carriedOver: { issues: 2, points: 2 },
    });
  });

  test('points are null when no issue has an estimate', () => {
    const stats = cycleStats(
      [{ issueId: 'a', category: 'backlog', estimate: null, atStart: true }],
      [{ estimate: null }],
    );
    expect(stats.carriedOver).toEqual({ issues: 1, points: null });
    expect(stats.completed).toEqual({ issues: 0, points: null });
  });
});

describe('dayTally', () => {
  test('counts the scope and the completed issues and points of one day', () => {
    expect(
      dayTally([
        { category: 'completed', estimate: 3 },
        { category: 'started', estimate: null },
        { category: 'canceled', estimate: 1 },
      ]),
    ).toEqual({ scope: { issues: 3, points: 4 }, completed: { issues: 1, points: 3 } });
    expect(dayTally([])).toEqual({
      scope: { issues: 0, points: null },
      completed: { issues: 0, points: null },
    });
  });
});

describe('tallyByCategory', () => {
  test('groups issues and points by status category', () => {
    expect(
      tallyByCategory([
        { category: 'started', estimate: 2 },
        { category: 'started', estimate: null },
        { category: 'completed', estimate: 5 },
      ]),
    ).toEqual({ started: { issues: 2, points: 2 }, completed: { issues: 1, points: 5 } });
  });
});

describe('naming cycles', () => {
  test('a cycle is called by its number, and its name when it has one', () => {
    expect(cycleLabel({ number: 12, name: '' })).toBe('Cycle 12');
    expect(cycleLabel({ number: 12, name: 'Launch prep' })).toBe('Cycle 12: Launch prep');
  });

  test('callers name a cycle as current, a number, or an id', () => {
    expect(CycleRefInput.parse('current')).toBe('current');
    expect(CycleRefInput.parse(12)).toBe(12);
    expect(CycleRefInput.parse('12')).toBe(12);
    const id = '0193a0d2-0000-7000-8000-000000000001';
    expect(CycleRefInput.parse(id)).toBe(id);
    expect(CycleRefInput.safeParse('next').success).toBe(false);
    expect(CycleRefInput.safeParse(0).success).toBe(false);
  });

  test('settings keep lengths, counts, and cooldowns in range', () => {
    expect(CycleSettingsFields.safeParse({ ...ON, lengthWeeks: 5 }).success).toBe(false);
    expect(CycleSettingsFields.safeParse({ ...ON, startWeekday: 0 }).success).toBe(false);
    expect(CycleSettingsFields.safeParse({ ...ON, upcoming: 0 }).success).toBe(false);
    expect(CycleSettingsFields.safeParse({ ...ON, cooldownDays: 15 }).success).toBe(false);
    expect(CycleSettingsFields.safeParse(ON).success).toBe(true);
  });
});

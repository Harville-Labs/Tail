import { describe, expect, test } from 'bun:test';
import { type BurndownReport, type ReportData, reportSummary, reportUnits } from './report.ts';
import { histogram } from './stats.ts';

const range = { from: '2026-09-07', to: '2026-11-29' };
const tally = (issues: number, points: number | null = null) => ({ issues, points });

function burndown(overrides: Partial<BurndownReport> = {}): BurndownReport {
  return {
    report: 'burndown',
    unit: 'issues',
    pointsAvailable: false,
    cycle: {
      number: 12,
      name: '',
      startDate: '2026-11-02',
      endDate: '2026-11-15',
      state: 'past',
      daysLeft: 0,
    },
    stats: {
      scopeAtStart: tally(16),
      added: tally(2),
      completed: tally(14),
      carriedOver: tally(4),
    },
    medianCycleTimeDays: 2.5,
    days: [
      { date: '2026-11-02', scope: 16, completed: 0, remaining: 16, ideal: 16 },
      { date: '2026-11-15', scope: 18, completed: 14, remaining: 4, ideal: 0 },
    ],
    ...overrides,
  };
}

const duration = (count: number, median: number | null, p85: number | null) => ({
  count,
  median,
  p85,
  histogram: histogram([]),
  weeks: [],
});

describe('reportSummary', () => {
  test('an ended cycle says what it finished, carried over, and its median cycle time', () => {
    expect(reportSummary(burndown())).toBe(
      'Cycle 12 finished 14 of 18 issues (78%); 4 carried over; median cycle time 2.5 days.',
    );
  });

  test('a running cycle says how many days are left and where the ideal line is', () => {
    const running = burndown({
      cycle: { ...burndown().cycle, name: 'Launch', state: 'current', daysLeft: 3 },
      stats: null,
      medianCycleTimeDays: null,
      days: [
        { date: '2026-11-02', scope: 10, completed: 0, remaining: 10, ideal: 10 },
        { date: '2026-11-12', scope: 12, completed: 5, remaining: 7, ideal: 2.31 },
        { date: '2026-11-13', scope: null, completed: null, remaining: null, ideal: 1.54 },
      ],
    });
    expect(reportSummary(running)).toBe(
      'Cycle 12: Launch has 3 days left: 5 of 12 issues (42%) completed; 7 remain, against 2.3 on the ideal line.',
    );
  });

  test('a cycle with nothing recorded, or not started, says so', () => {
    const empty = burndown({ cycle: { ...burndown().cycle, state: 'current' }, days: [] });
    expect(reportSummary(empty)).toStartWith('Cycle 12 has no recorded days yet.');
    const upcoming = burndown({ cycle: { ...burndown().cycle, state: 'upcoming' } });
    expect(reportSummary(upcoming)).toBe('Cycle 12 starts on Nov 2, 2026.');
  });

  test('points read as points', () => {
    const points = burndown({
      unit: 'points',
      stats: {
        scopeAtStart: tally(40),
        added: tally(0),
        completed: tally(31),
        carriedOver: tally(4, 9),
      },
      days: [{ date: '2026-11-15', scope: 40, completed: 31, remaining: 9, ideal: 0 }],
    });
    expect(reportSummary(points)).toBe(
      'Cycle 12 finished 31 of 40 points (78%); 9 carried over; median cycle time 2.5 days.',
    );
  });

  test('a milestone says how much is closed, when it is due, and how scope moved', () => {
    const milestone: ReportData = {
      report: 'milestone',
      unit: 'issues',
      pointsAvailable: false,
      milestone: {
        id: 'm1',
        title: 'Launch',
        dueDate: '2026-12-01',
        state: 'open',
        createdOn: '2026-11-01',
      },
      days: [
        { date: '2026-11-01', scope: 15, done: 0 },
        { date: '2026-11-20', scope: 20, done: 12 },
        { date: '2026-11-21', scope: null, done: null },
      ],
    };
    expect(reportSummary(milestone)).toBe(
      'Launch: 12 of 20 issues closed (60%), due Dec 1, 2026. Scope went from 15 to 20 since Nov 1, 2026.',
    );
    expect(reportSummary({ ...milestone, days: [] })).toBe(
      'Launch has no issues yet, due Dec 1, 2026.',
    );
  });

  test('throughput gives the total, the weekly average, and the most common type', () => {
    const week = (total: number, bug: number, feature: number) => ({
      week: '2026-11-02',
      total,
      bug,
      feature,
      task: total - bug - feature,
      feedback: 0,
    });
    const data: ReportData = {
      report: 'throughput',
      range,
      weeks: [week(4, 3, 1), week(3, 1, 0), week(0, 0, 0)],
    };
    expect(reportSummary(data)).toBe(
      '7 issues completed from Sep 7, 2026 to Nov 29, 2026, 2.3 a week on average; the most common type was Bug (4).',
    );
    expect(reportSummary({ ...data, weeks: [week(0, 0, 0)] })).toBe(
      'No issues were completed from Sep 7, 2026 to Nov 29, 2026.',
    );
  });

  test('cycle time gives both medians with their 85th percentiles', () => {
    const data: ReportData = {
      report: 'cycle-time',
      range,
      lead: duration(28, 9, 21),
      cycle: duration(25, 2.5, 6),
    };
    expect(reportSummary(data)).toBe(
      '28 issues completed from Sep 7, 2026 to Nov 29, 2026: median cycle time 2.5 days (85th percentile 6 days); median lead time 9 days (85th percentile 21 days).',
    );
    expect(reportSummary({ ...data, cycle: duration(0, null, null) })).toContain(
      'no cycle time yet',
    );
    expect(reportSummary({ ...data, lead: duration(0, null, null) })).toBe(
      'No issues were completed from Sep 7, 2026 to Nov 29, 2026.',
    );
  });

  test('flow names the non-empty categories on the last day and how many completed', () => {
    const day = (date: string, completed: number) => ({
      date,
      triage: 2,
      backlog: 0,
      unstarted: 3,
      started: 1,
      review: 0,
      completed,
      canceled: 0,
    });
    const data: ReportData = {
      report: 'flow',
      range,
      days: [day('2026-09-07', 10), day('2026-11-29', 21)],
    };
    expect(reportSummary(data)).toBe(
      'On Nov 29, 2026: 2 triage, 3 unstarted, 1 started, 21 completed. 11 issues completed from Sep 7, 2026 to Nov 29, 2026.',
    );
  });

  test('intake gives feedback received, the median wait, and what waits now', () => {
    const data: ReportData = {
      report: 'intake',
      range,
      weeks: [
        { week: '2026-11-16', received: 3, triaged: 2, medianWaitDays: 1 },
        { week: '2026-11-23', received: 1, triaged: 0, medianWaitDays: null },
      ],
      waitingNow: 1,
      medianWaitDays: 1.5,
    };
    expect(reportSummary(data)).toBe(
      '4 feedback reports arrived through intake from Sep 7, 2026 to Nov 29, 2026; issues waited a median of 1.5 days before leaving triage. 1 issue is waiting in triage now.',
    );
  });
});

describe('reportUnits', () => {
  test('names the unit of every series field', () => {
    expect(reportUnits(burndown({ unit: 'points' }))).toEqual({
      scope: 'points',
      completed: 'points',
      remaining: 'points',
      ideal: 'points',
    });
    expect(
      reportUnits({ report: 'intake', range, weeks: [], waitingNow: 0, medianWaitDays: null }),
    ).toEqual({
      received: 'issues',
      triaged: 'issues',
      waitingNow: 'issues',
      medianWaitDays: 'days',
    });
  });
});

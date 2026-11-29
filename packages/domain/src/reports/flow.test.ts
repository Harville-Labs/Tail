import { describe, expect, test } from 'bun:test';
import { journey } from './fixtures.ts';
import { cumulativeFlow, durations, intake, throughput } from './flow.ts';

const range = { from: '2026-11-02', to: '2026-11-15' };

describe('throughput', () => {
  const histories = [
    journey('2026-10-20T00:00:00Z', [['2026-11-03T10:00:00Z', 'completed']], { type: 'bug' }),
    journey('2026-10-20T00:00:00Z', [['2026-11-08T23:59:59Z', 'completed']], { type: 'feature' }),
    journey('2026-10-20T00:00:00Z', [['2026-11-09T00:00:00Z', 'completed']], { type: 'bug' }),
    // Completed before the range, canceled, still open, and completed after it: none count.
    journey('2026-10-20T00:00:00Z', [['2026-11-01T23:59:59Z', 'completed']]),
    journey('2026-10-20T00:00:00Z', [['2026-11-04T00:00:00Z', 'canceled']]),
    journey('2026-10-20T00:00:00Z', [['2026-11-04T00:00:00Z', 'started']]),
    journey('2026-10-20T00:00:00Z', [['2026-11-16T00:00:00Z', 'completed']]),
  ];

  test('counts completions by UTC week, stacked by type, with empty weeks as zero', () => {
    expect(throughput(histories, range)).toEqual([
      { week: '2026-11-02', total: 2, bug: 1, feature: 1, task: 0, feedback: 0 },
      { week: '2026-11-09', total: 1, bug: 1, feature: 0, task: 0, feedback: 0 },
    ]);
  });

  test('a reopened issue counts once, in the week it was last completed', () => {
    const reopened = journey('2026-10-20T00:00:00Z', [
      ['2026-11-03T00:00:00Z', 'completed'],
      ['2026-11-04T00:00:00Z', 'started'],
      ['2026-11-10T00:00:00Z', 'completed'],
    ]);
    expect(throughput([reopened], range).map((w) => w.total)).toEqual([0, 1]);
  });
});

describe('durations', () => {
  const histories = [
    // Lead 4 days, cycle 2 days.
    journey('2026-11-02T00:00:00Z', [
      ['2026-11-03T00:00:00Z', 'unstarted'],
      ['2026-11-04T00:00:00Z', 'started'],
      ['2026-11-05T00:00:00Z', 'review'],
      ['2026-11-06T00:00:00Z', 'completed'],
    ]),
    // Lead 10 days, cycle 1 day, through review only.
    journey('2026-11-01T00:00:00Z', [
      ['2026-11-10T00:00:00Z', 'review'],
      ['2026-11-11T00:00:00Z', 'completed'],
    ]),
    // Closed straight from backlog: lead time only.
    journey('2026-11-02T00:00:00Z', [['2026-11-03T12:00:00Z', 'completed']], {
      start: 'backlog',
    }),
    // Started, stopped, restarted: cycle time runs from the first start.
    journey('2026-11-02T00:00:00Z', [
      ['2026-11-02T12:00:00Z', 'started'],
      ['2026-11-03T00:00:00Z', 'backlog'],
      ['2026-11-04T00:00:00Z', 'started'],
      ['2026-11-05T12:00:00Z', 'completed'],
    ]),
  ];

  test('lead time runs from creation and cycle time from first started or review', () => {
    const { lead, cycle } = durations(histories, range);
    expect(lead.count).toBe(4);
    expect(cycle.count).toBe(3);
    expect(lead.median).toBe(3.75);
    expect(cycle.median).toBe(2);
    expect(cycle.p85).toBe(2.7);
  });

  test('groups each issue by its completion week', () => {
    const { lead } = durations(histories, range);
    expect(lead.weeks).toEqual([
      { week: '2026-11-02', count: 3, median: 3.5, p85: 3.85 },
      { week: '2026-11-09', count: 1, median: 10, p85: 10 },
    ]);
  });

  test('buckets durations for the histogram', () => {
    const { lead } = durations(histories, range);
    expect(lead.histogram.filter((b) => b.count > 0).map((b) => [b.bucket, b.count])).toEqual([
      ['1–2 days', 1],
      ['3–5 days', 2],
      ['8–13 days', 1],
    ]);
  });

  test('an empty range has no medians', () => {
    const { lead } = durations([], range);
    expect(lead).toMatchObject({ count: 0, median: null, p85: null });
    expect(lead.weeks.every((w) => w.median === null)).toBe(true);
  });
});

describe('cumulativeFlow', () => {
  test('counts issues per category at the end of each day, from the day each was created', () => {
    const histories = [
      journey('2026-11-02T10:00:00Z', [
        ['2026-11-03T10:00:00Z', 'started'],
        ['2026-11-04T10:00:00Z', 'completed'],
      ]),
      journey('2026-11-03T10:00:00Z', []),
      journey('2026-10-01T10:00:00Z', [], { start: 'canceled' }),
    ];
    const days = cumulativeFlow(histories, { from: '2026-11-01', to: '2026-11-04' });
    const pick = (d: (typeof days)[number]) => [
      d.date,
      d.triage,
      d.started,
      d.completed,
      d.canceled,
    ];
    expect(days.map(pick)).toEqual([
      ['2026-11-01', 0, 0, 0, 1],
      ['2026-11-02', 1, 0, 0, 1],
      ['2026-11-03', 1, 1, 0, 1],
      ['2026-11-04', 1, 0, 1, 1],
    ]);
    expect(days[0]).toMatchObject({ backlog: 0, unstarted: 0, review: 0 });
  });
});

describe('intake', () => {
  const now = Date.parse('2026-11-15T12:00:00Z');
  const histories = [
    // Feedback that waited 1 day in triage, then went to the backlog.
    journey('2026-11-02T00:00:00Z', [['2026-11-03T00:00:00Z', 'backlog']], { source: 'intake' }),
    // Feedback still waiting.
    journey('2026-11-10T00:00:00Z', [], { source: 'intake' }),
    // A web issue that waited 3 days, came back, and waits again.
    journey('2026-11-09T00:00:00Z', [
      ['2026-11-12T00:00:00Z', 'unstarted'],
      ['2026-11-13T00:00:00Z', 'triage'],
    ]),
    // Feedback from before the range that left triage in it, after 5 days.
    journey('2026-10-30T00:00:00Z', [['2026-11-04T00:00:00Z', 'canceled']], { source: 'intake' }),
  ];

  test('counts feedback by the week it arrived and triage waits by the week they ended', () => {
    const report = intake(histories, range, now);
    expect(report.weeks).toEqual([
      { week: '2026-11-02', received: 1, triaged: 2, medianWaitDays: 3 },
      { week: '2026-11-09', received: 1, triaged: 1, medianWaitDays: 3 },
    ]);
    expect(report.medianWaitDays).toBe(3);
    expect(report.waitingNow).toBe(2);
  });

  test('with nothing in range there is no median wait', () => {
    expect(intake([], range, now)).toMatchObject({ waitingNow: 0, medianWaitDays: null });
  });
});

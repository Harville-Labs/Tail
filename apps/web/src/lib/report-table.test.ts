import { describe, expect, test } from 'bun:test';
import { histogram } from '@tail/domain';
import type { Report } from '@tail/server';
import { reportTables, toCsv, toText } from './report-table.ts';

const common = {
  project: 'TAIL',
  title: 'Report',
  filters: { label: null, type: null, assignee: null },
  units: {},
  summary: '',
};
const range = { from: '2026-11-02', to: '2026-11-15' };

describe('reportTables', () => {
  test('burndown has a row per day with the unit in each header and blanks as null', () => {
    const report: Report<'burndown'> = {
      ...common,
      report: 'burndown',
      unit: 'points',
      pointsAvailable: true,
      cycle: {
        number: 1,
        name: '',
        startDate: '2026-11-02',
        endDate: '2026-11-03',
        state: 'current',
        daysLeft: 1,
      },
      stats: null,
      medianCycleTimeDays: null,
      days: [
        { date: '2026-11-02', scope: 8, completed: 2, remaining: 6, ideal: 8 },
        { date: '2026-11-03', scope: null, completed: null, remaining: null, ideal: 0 },
      ],
    };
    const [table] = reportTables(report);
    expect(table?.columns).toEqual([
      'Date',
      'Scope (points)',
      'Completed (points)',
      'Remaining (points)',
      'Ideal (points)',
    ]);
    expect(table && toCsv(table)).toBe(
      'Date,Scope (points),Completed (points),Remaining (points),Ideal (points)\r\n2026-11-02,8,2,6,8\r\n2026-11-03,,,,0',
    );
    expect(table && toText(table)).toContain('2026-11-03 | – | – | – | 0');
  });

  test('cycle time has a distribution table and a weekly table', () => {
    const duration = (median: number | null) => ({
      count: 1,
      median,
      p85: median,
      histogram: histogram(median === null ? [] : [median]),
      weeks: [{ week: '2026-11-02', count: 1, median, p85: median }],
    });
    const report: Report<'cycle-time'> = {
      ...common,
      report: 'cycle-time',
      range,
      lead: duration(4),
      cycle: duration(null),
    };
    const [distribution, weekly] = reportTables(report);
    expect(distribution?.rows[3]).toEqual(['3–5 days', 0, 1]);
    expect(weekly?.rows).toEqual([['2026-11-02', 1, null, null, 4, 4]]);
  });

  test('throughput lists each type, then the total', () => {
    const report: Report<'throughput'> = {
      ...common,
      report: 'throughput',
      range,
      weeks: [{ week: '2026-11-02', total: 3, bug: 2, feature: 1, task: 0, feedback: 0 }],
    };
    expect(reportTables(report)[0]?.rows).toEqual([['2026-11-02', 2, 1, 0, 0, 3]]);
  });
});

describe('toCsv', () => {
  test('quotes commas and quotes, and defuses cells a spreadsheet would run', () => {
    const csv = toCsv({
      title: 't',
      columns: ['A, B', 'C'],
      rows: [
        ['say "hi"', '=SUM(A1)'],
        ['-1', -1],
      ],
    });
    expect(csv).toBe('"A, B",C\r\n"say ""hi""",\'=SUM(A1)\r\n\'-1,-1');
  });
});

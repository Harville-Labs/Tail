import { CATEGORY_LABELS, ISSUE_TYPES, STATUS_CATEGORIES, TYPE_LABELS } from '@tail/domain';
import type { Report } from '@tail/server';

export type Cell = string | number | null;

/** One chart's data as rows, for its table view, its CSV, and the MCP tool's text. */
export type ReportTable = { title: string; columns: string[]; rows: Cell[][] };

const unitLabel = (unit: 'issues' | 'points') => (unit === 'issues' ? 'issues' : 'points');

function burndownTables(report: Report<'burndown'>): ReportTable[] {
  const u = unitLabel(report.unit);
  return [
    {
      title: 'Burndown and burnup',
      columns: ['Date', `Scope (${u})`, `Completed (${u})`, `Remaining (${u})`, `Ideal (${u})`],
      rows: report.days.map((d) => [d.date, d.scope, d.completed, d.remaining, d.ideal]),
    },
  ];
}

function milestoneTables(report: Report<'milestone'>): ReportTable[] {
  const u = unitLabel(report.unit);
  return [
    {
      title: 'Milestone progress',
      columns: ['Date', `Scope (${u})`, `Closed (${u})`],
      rows: report.days.map((d) => [d.date, d.scope, d.done]),
    },
  ];
}

function throughputTables(report: Report<'throughput'>): ReportTable[] {
  return [
    {
      title: 'Issues completed per week',
      columns: [
        'Week of',
        ...ISSUE_TYPES.map((t) => `${TYPE_LABELS[t]} (issues)`),
        'Total (issues)',
      ],
      rows: report.weeks.map((w) => [w.week, ...ISSUE_TYPES.map((t) => w[t]), w.total]),
    },
  ];
}

function cycleTimeTables(report: Report<'cycle-time'>): ReportTable[] {
  const { lead, cycle } = report;
  return [
    {
      title: 'Distribution',
      columns: ['Days', 'Cycle time (issues)', 'Lead time (issues)'],
      rows: cycle.histogram.map((b, i) => [b.bucket, b.count, lead.histogram[i]?.count ?? 0]),
    },
    {
      title: 'Median and 85th percentile by week',
      columns: [
        'Week of',
        'Completed (issues)',
        'Cycle time median (days)',
        'Cycle time 85th percentile (days)',
        'Lead time median (days)',
        'Lead time 85th percentile (days)',
      ],
      rows: lead.weeks.map((w, i) => {
        const c = cycle.weeks[i];
        return [w.week, w.count, c?.median ?? null, c?.p85 ?? null, w.median, w.p85];
      }),
    },
  ];
}

function flowTables(report: Report<'flow'>): ReportTable[] {
  return [
    {
      title: 'Issues per status category',
      columns: ['Date', ...STATUS_CATEGORIES.map((c) => `${CATEGORY_LABELS[c]} (issues)`)],
      rows: report.days.map((d) => [d.date, ...STATUS_CATEGORIES.map((c) => d[c])]),
    },
  ];
}

function intakeTables(report: Report<'intake'>): ReportTable[] {
  return [
    {
      title: 'Intake and triage by week',
      columns: [
        'Week of',
        'Feedback received (issues)',
        'Left triage (issues)',
        'Median wait in triage (days)',
      ],
      rows: report.weeks.map((w) => [w.week, w.received, w.triaged, w.medianWaitDays]),
    },
  ];
}

export function reportTables(report: Report): ReportTable[] {
  switch (report.report) {
    case 'burndown':
      return burndownTables(report);
    case 'milestone':
      return milestoneTables(report);
    case 'throughput':
      return throughputTables(report);
    case 'cycle-time':
      return cycleTimeTables(report);
    case 'flow':
      return flowTables(report);
    case 'intake':
      return intakeTables(report);
  }
}

function csvCell(cell: Cell): string {
  if (cell === null) return '';
  const text = typeof cell === 'string' && /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : String(cell);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * The table as CSV with a header row. Empty cells are blank, and a cell that a spreadsheet
 * would run as a formula is quoted with a leading apostrophe.
 */
export function toCsv(table: ReportTable): string {
  return [table.columns, ...table.rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

/** The table as aligned plain text, with a dash for empty cells. */
export function toText(table: ReportTable): string {
  const lines = table.rows.map((row) => row.map((cell) => (cell === null ? '–' : String(cell))));
  return [`${table.title}:`, table.columns.join(' | '), ...lines.map((l) => l.join(' | '))].join(
    '\n',
  );
}

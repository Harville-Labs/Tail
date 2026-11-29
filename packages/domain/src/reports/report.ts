import type { CycleState, CycleStats } from '../cycles.ts';
import { cycleLabel } from '../cycles.ts';
import { ISSUE_TYPES, TYPE_LABELS } from '../issue.ts';
import { formatDueDate, type MilestoneState } from '../planning.ts';
import { CATEGORY_LABELS, STATUS_CATEGORIES } from '../status.ts';
import type { DurationStats, FlowDay, IntakeSummary, IntakeWeek, ThroughputWeek } from './flow.ts';
import type { DateRange, ReportUnit } from './params.ts';
import type { BurndownDay, MilestoneDay } from './scope.ts';

export type BurndownReport = {
  report: 'burndown';
  unit: ReportUnit;
  /** Whether any issue in the cycle has an estimate, so `unit: points` has numbers. */
  pointsAvailable: boolean;
  cycle: {
    number: number;
    name: string;
    startDate: string;
    endDate: string;
    state: CycleState;
    daysLeft: number;
  };
  stats: CycleStats | null;
  /** Median cycle time of the cycle's completed issues, in days. */
  medianCycleTimeDays: number | null;
  days: BurndownDay[];
};

export type MilestoneReport = {
  report: 'milestone';
  unit: ReportUnit;
  pointsAvailable: boolean;
  milestone: {
    id: string;
    title: string;
    dueDate: string | null;
    state: MilestoneState;
    createdOn: string;
  };
  days: MilestoneDay[];
};

export type ThroughputReport = { report: 'throughput'; range: DateRange; weeks: ThroughputWeek[] };
export type CycleTimeReport = {
  report: 'cycle-time';
  range: DateRange;
  lead: DurationStats;
  cycle: DurationStats;
};
export type FlowReport = { report: 'flow'; range: DateRange; days: FlowDay[] };
export type IntakeReport = { report: 'intake'; range: DateRange } & IntakeSummary;

export type ReportData =
  | BurndownReport
  | MilestoneReport
  | ThroughputReport
  | CycleTimeReport
  | FlowReport
  | IntakeReport;

export type Unit = 'issues' | 'points' | 'days';

/** The unit of every number in a report's series, by field name. */
export function reportUnits(data: ReportData): Record<string, Unit> {
  const each = (fields: readonly string[], unit: Unit) =>
    Object.fromEntries(fields.map((field) => [field, unit]));
  switch (data.report) {
    case 'burndown':
      return each(['scope', 'completed', 'remaining', 'ideal'], data.unit);
    case 'milestone':
      return each(['scope', 'done'], data.unit);
    case 'throughput':
      return each(['total', ...ISSUE_TYPES], 'issues');
    case 'cycle-time':
      return { ...each(['count'], 'issues'), ...each(['median', 'p85', 'min', 'max'], 'days') };
    case 'flow':
      return each(STATUS_CATEGORIES, 'issues');
    case 'intake':
      return {
        ...each(['received', 'triaged', 'waitingNow'], 'issues'),
        medianWaitDays: 'days',
      };
  }
}

const num = (n: number) => String(Math.round(n * 10) / 10);
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const percent = (part: number, whole: number) =>
  whole === 0 ? '' : ` (${Math.round((part / whole) * 100)}%)`;
const span = (range: DateRange) =>
  `from ${formatDueDate(range.from)} to ${formatDueDate(range.to)}`;

function burndownSummary(data: BurndownReport): string {
  const label = cycleLabel(data.cycle);
  if (data.cycle.state === 'upcoming')
    return `${label} starts on ${formatDueDate(data.cycle.startDate)}.`;
  const recorded = data.days.filter((d) => d.scope !== null && d.completed !== null);
  const last = recorded.at(-1);
  if (!last || last.scope === null || last.completed === null) {
    return `${label} has no recorded days yet. The daily job records one each day the cycle runs.`;
  }
  const unit = data.unit === 'issues' ? 'issue' : 'point';
  const done = `${num(last.completed)} of ${plural(last.scope, unit)}${percent(last.completed, last.scope)}`;
  const cycleTime =
    data.medianCycleTimeDays === null
      ? ''
      : `; median cycle time ${plural(data.medianCycleTimeDays, 'day')}`;
  if (data.cycle.state === 'past') {
    const carried = data.stats?.carriedOver;
    const carriedAmount = data.unit === 'issues' ? carried?.issues : carried?.points;
    const carriedText = carriedAmount == null ? '' : `; ${num(carriedAmount)} carried over`;
    return `${label} finished ${done}${carriedText}${cycleTime}.`;
  }
  const ideal = data.days.find((d) => d.date === last.date)?.ideal;
  const idealText = ideal == null ? '' : `, against ${num(ideal)} on the ideal line`;
  return `${label} has ${plural(data.cycle.daysLeft, 'day')} left: ${done} completed; ${num(last.scope - last.completed)} remain${idealText}${cycleTime}.`;
}

function milestoneSummary(data: MilestoneReport): string {
  const known = data.days.filter((d) => d.scope !== null && d.done !== null);
  const first = known[0];
  const last = known.at(-1);
  const { title, dueDate } = data.milestone;
  const due = dueDate ? `, due ${formatDueDate(dueDate)}` : '';
  if (!first || !last || last.scope === null || last.done === null) {
    return `${title} has no ${data.unit === 'issues' ? 'issues' : 'estimated issues'} yet${due}.`;
  }
  const unit = data.unit === 'issues' ? 'issue' : 'point';
  const grew =
    first.scope !== last.scope
      ? ` Scope went from ${num(first.scope ?? 0)} to ${num(last.scope)} since ${formatDueDate(first.date)}.`
      : '';
  return `${title}: ${num(last.done)} of ${plural(last.scope, unit)} closed${percent(last.done, last.scope)}${due}.${grew}`;
}

function throughputSummary(data: ThroughputReport): string {
  const total = data.weeks.reduce((sum, w) => sum + w.total, 0);
  if (total === 0) return `No issues were completed ${span(data.range)}.`;
  const top = [...ISSUE_TYPES].sort(
    (a, b) => data.weeks.reduce((s, w) => s + w[b], 0) - data.weeks.reduce((s, w) => s + w[a], 0),
  )[0];
  const topCount = top ? data.weeks.reduce((s, w) => s + w[top], 0) : 0;
  const perWeek = total / Math.max(1, data.weeks.length);
  const topText = top ? `; the most common type was ${TYPE_LABELS[top]} (${topCount})` : '';
  return `${plural(total, 'issue')} completed ${span(data.range)}, ${num(perWeek)} a week on average${topText}.`;
}

function durationText(name: string, stats: DurationStats): string {
  if (stats.median === null) return `no ${name} yet`;
  return `median ${name} ${plural(stats.median, 'day')} (85th percentile ${plural(stats.p85 ?? 0, 'day')})`;
}

function cycleTimeSummary(data: CycleTimeReport): string {
  if (data.lead.count === 0) return `No issues were completed ${span(data.range)}.`;
  return `${plural(data.lead.count, 'issue')} completed ${span(data.range)}: ${durationText('cycle time', data.cycle)}; ${durationText('lead time', data.lead)}.`;
}

function flowSummary(data: FlowReport): string {
  const first = data.days[0];
  const last = data.days.at(-1);
  if (!first || !last) return 'No days in range.';
  const parts = STATUS_CATEGORIES.filter((c) => last[c] > 0).map(
    (c) => `${last[c]} ${CATEGORY_LABELS[c].toLowerCase()}`,
  );
  if (parts.length === 0) return `The project had no issues on ${formatDueDate(last.date)}.`;
  const grew = last.completed - first.completed;
  return `On ${formatDueDate(last.date)}: ${parts.join(', ')}. ${plural(grew, 'issue')} completed ${span(data.range)}.`;
}

function intakeSummary(data: IntakeReport): string {
  const received = data.weeks.reduce((sum, w: IntakeWeek) => sum + w.received, 0);
  const wait =
    data.medianWaitDays === null
      ? 'no issue left triage in that time'
      : `issues waited a median of ${plural(data.medianWaitDays, 'day')} before leaving triage`;
  return `${plural(received, 'feedback report')} arrived through intake ${span(data.range)}; ${wait}. ${plural(data.waitingNow, 'issue')} ${data.waitingNow === 1 ? 'is' : 'are'} waiting in triage now.`;
}

/** One plain paragraph an agent or a person can read instead of the numbers. */
export function reportSummary(data: ReportData): string {
  switch (data.report) {
    case 'burndown':
      return burndownSummary(data);
    case 'milestone':
      return milestoneSummary(data);
    case 'throughput':
      return throughputSummary(data);
    case 'cycle-time':
      return cycleTimeSummary(data);
    case 'flow':
      return flowSummary(data);
    case 'intake':
      return intakeSummary(data);
  }
}

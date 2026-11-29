import { ISSUE_TYPES, type IssueType } from '../issue.ts';
import { STATUS_CATEGORIES, type StatusCategory } from '../status.ts';
import { completedAt, type IssueHistory, startedAt, triageStays, valueAt } from './history.ts';
import type { DateRange } from './params.ts';
import {
  dayOf,
  daysBetween,
  durationDays,
  endOfDay,
  type HistogramBucket,
  histogram,
  median,
  percentile,
  startOfDay,
  weekOf,
  weeksBetween,
} from './stats.ts';

const within = (at: number, range: DateRange) =>
  at >= startOfDay(range.from) && at <= endOfDay(range.to);

/** Issues completed in one week, in total and by type. */
export type ThroughputWeek = { week: string; total: number } & Record<IssueType, number>;

/** Issues that entered a `completed` status and stayed there, by the week they did. */
export function throughput(histories: readonly IssueHistory[], range: DateRange): ThroughputWeek[] {
  const weeks = new Map(
    weeksBetween(range.from, range.to).map((week) => [
      week,
      {
        week,
        total: 0,
        ...(Object.fromEntries(ISSUE_TYPES.map((t) => [t, 0])) as Record<IssueType, number>),
      },
    ]),
  );
  for (const history of histories) {
    const done = completedAt(history);
    if (done === null || !within(done, range)) continue;
    const row = weeks.get(weekOf(dayOf(done)));
    if (!row) continue;
    row.total += 1;
    row[history.type] += 1;
  }
  return [...weeks.values()];
}

export type DurationWeek = {
  week: string;
  count: number;
  median: number | null;
  p85: number | null;
};

/** One duration's distribution over issues completed in a range, in days. */
export type DurationStats = {
  count: number;
  median: number | null;
  p85: number | null;
  histogram: HistogramBucket[];
  weeks: DurationWeek[];
};

function durationStats(samples: readonly { week: string; days: number }[], weeks: string[]) {
  const days = samples.map((s) => s.days);
  return {
    count: days.length,
    median: median(days),
    p85: percentile(days, 0.85),
    histogram: histogram(days),
    weeks: weeks.map((week) => {
      const inWeek = samples.filter((s) => s.week === week).map((s) => s.days);
      return {
        week,
        count: inWeek.length,
        median: median(inWeek),
        p85: percentile(inWeek, 0.85),
      };
    }),
  };
}

/**
 * Lead time (created to completed) and cycle time (first started to completed) of the issues
 * completed in the range, grouped by the week they were completed. An issue that never entered
 * `started` or `review` has a lead time but no cycle time.
 */
export function durations(
  histories: readonly IssueHistory[],
  range: DateRange,
): { lead: DurationStats; cycle: DurationStats } {
  const lead: { week: string; days: number }[] = [];
  const cycle: { week: string; days: number }[] = [];
  for (const history of histories) {
    const done = completedAt(history);
    if (done === null || !within(done, range)) continue;
    const week = weekOf(dayOf(done));
    lead.push({ week, days: durationDays(history.createdAt, done) });
    const started = startedAt(history);
    if (started !== null && started <= done) {
      cycle.push({ week, days: durationDays(started, done) });
    }
  }
  const weeks = weeksBetween(range.from, range.to);
  return { lead: durationStats(lead, weeks), cycle: durationStats(cycle, weeks) };
}

/** How many issues sat in each status category at the end of one day. */
export type FlowDay = { date: string } & Record<StatusCategory, number>;

/** Issues per status category at the end of each day, for a cumulative flow diagram. */
export function cumulativeFlow(histories: readonly IssueHistory[], range: DateRange): FlowDay[] {
  return daysBetween(range.from, range.to).map((date) => {
    const at = endOfDay(date);
    const counts = Object.fromEntries(STATUS_CATEGORIES.map((c) => [c, 0])) as Record<
      StatusCategory,
      number
    >;
    for (const history of histories) {
      const category = valueAt(history.category, at);
      if (category) counts[category] += 1;
    }
    return { date, ...counts };
  });
}

/** One week of intake: feedback received, issues that left triage, and their median wait. */
export type IntakeWeek = {
  week: string;
  received: number;
  triaged: number;
  medianWaitDays: number | null;
};

export type IntakeSummary = {
  weeks: IntakeWeek[];
  /** Issues in a `triage` status at `now`. */
  waitingNow: number;
  /** The median wait of every stay in triage that ended in the range. */
  medianWaitDays: number | null;
};

/**
 * Feedback from intake forms by the week it arrived, and how long issues waited in triage: each
 * stay in a `triage` status counts in the week it ended.
 */
export function intake(
  histories: readonly IssueHistory[],
  range: DateRange,
  now: number,
): IntakeSummary {
  const weeks = weeksBetween(range.from, range.to);
  const received = new Map(weeks.map((week) => [week, 0]));
  const waits: { week: string; days: number }[] = [];
  let waitingNow = 0;
  for (const history of histories) {
    if (history.source === 'intake' && within(history.createdAt, range)) {
      const week = weekOf(dayOf(history.createdAt));
      received.set(week, (received.get(week) ?? 0) + 1);
    }
    for (const stay of triageStays(history)) {
      if (stay.end === null) {
        if (stay.start <= now) waitingNow += 1;
        continue;
      }
      if (!within(stay.end, range)) continue;
      waits.push({ week: weekOf(dayOf(stay.end)), days: durationDays(stay.start, stay.end) });
    }
  }
  return {
    weeks: weeks.map((week) => {
      const inWeek = waits.filter((w) => w.week === week).map((w) => w.days);
      return {
        week,
        received: received.get(week) ?? 0,
        triaged: inWeek.length,
        medianWaitDays: median(inWeek),
      };
    }),
    waitingNow,
    medianWaitDays: median(waits.map((w) => w.days)),
  };
}

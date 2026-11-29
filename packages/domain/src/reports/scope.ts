import type { CycleDay, Tally } from '../cycles.ts';
import { isClosedCategory } from '../status.ts';
import { type IssueHistory, valueAt } from './history.ts';
import type { ReportUnit } from './params.ts';
import { daysBetween, endOfDay, round } from './stats.ts';

/** One day of a cycle's burndown and burnup. Days the daily job didn't record are null. */
export type BurndownDay = {
  date: string;
  scope: number | null;
  completed: number | null;
  remaining: number | null;
  /** Where remaining would be if work finished at an even pace from the cycle's start. */
  ideal: number | null;
};

const pick = (tally: Tally, unit: ReportUnit) => (unit === 'issues' ? tally.issues : tally.points);

/**
 * Every day of a cycle with its recorded scope and completed work in `unit`, and the ideal line
 * from the first recorded scope on the start day down to zero on the last day.
 */
export function burndownDays(
  cycle: { startDate: string; endDate: string },
  recorded: readonly CycleDay[],
  unit: ReportUnit,
): BurndownDay[] {
  const byDate = new Map(recorded.map((day) => [day.date, day]));
  const dates = daysBetween(cycle.startDate, cycle.endDate);
  const first = recorded.find((day) => day.date >= cycle.startDate);
  const start = first ? pick(first.scope, unit) : null;
  const last = Math.max(1, dates.length - 1);
  return dates.map((date, index) => {
    const day = byDate.get(date);
    const scope = day ? pick(day.scope, unit) : null;
    const completed = day ? pick(day.completed, unit) : null;
    return {
      date,
      scope,
      completed,
      remaining: scope === null || completed === null ? null : scope - completed,
      ideal: start === null ? null : round((start * (last - index)) / last),
    };
  });
}

/** Whether any recorded day has an estimate total, so the points view has something to show. */
export function cycleHasPoints(recorded: readonly CycleDay[]): boolean {
  return recorded.some((day) => day.scope.points !== null);
}

/** One day of a milestone: its issues at the end of the day and how many of them were closed. */
export type MilestoneDay = { date: string; scope: number | null; done: number | null };

/**
 * A milestone's scope and closed work at the end of each day from `from` to `to`, read from each
 * issue's history. Closed means a `completed` or `canceled` status, the same rule as the
 * milestone's progress bar. Days after `today` are null so the chart can reach the due date.
 * Points are null on a day when no issue in the milestone has an estimate.
 */
export function milestoneDays(
  histories: readonly IssueHistory[],
  milestoneId: string,
  range: { from: string; to: string },
  today: string,
  unit: ReportUnit,
): MilestoneDay[] {
  return daysBetween(range.from, range.to).map((date) => {
    if (date > today) return { date, scope: null, done: null };
    const at = endOfDay(date);
    let scope = 0;
    let done = 0;
    let estimated = false;
    for (const history of histories) {
      if (valueAt(history.milestone, at) !== milestoneId) continue;
      const category = valueAt(history.category, at);
      const estimate = valueAt(history.estimate, at) ?? null;
      if (estimate !== null) estimated = true;
      const amount = unit === 'issues' ? 1 : (estimate ?? 0);
      scope += amount;
      if (category && isClosedCategory(category)) done += amount;
    }
    if (unit === 'points' && !estimated) return { date, scope: null, done: null };
    return { date, scope, done };
  });
}

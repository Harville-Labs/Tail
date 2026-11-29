import { z } from 'zod';
import { CycleRefInput } from '../cycles.ts';
import { UserId } from '../ids.ts';
import { IssueType } from '../issue.ts';
import { addDays, DueDate } from '../planning.ts';
import { weekOf } from './stats.ts';

export const REPORT_NAMES = [
  'burndown',
  'milestone',
  'throughput',
  'cycle-time',
  'flow',
  'intake',
] as const;
export const ReportName = z.enum(REPORT_NAMES);
export type ReportName = z.infer<typeof ReportName>;

export const REPORT_TITLES: Record<ReportName, string> = {
  burndown: 'Cycle burndown',
  milestone: 'Milestone progress',
  throughput: 'Throughput',
  'cycle-time': 'Cycle time and lead time',
  flow: 'Cumulative flow',
  intake: 'Intake and triage',
};

export const REPORT_UNITS = ['issues', 'points'] as const;
export const ReportUnit = z.enum(REPORT_UNITS);
export type ReportUnit = z.infer<typeof ReportUnit>;

/** The longest range a report covers, so one request stays cheap. */
export const MAX_RANGE_DAYS = 366;
/** Weeks a range covers when the caller gives no `from`. */
export const DEFAULT_WEEKS = 12;

/**
 * Everything a report reads from the URL, the REST query, or an MCP call. Each report uses the
 * fields that apply to it: `cycle` and `unit` for burndown, `milestone` and `unit` for milestone
 * progress, and the range and filters for the rest. Filters match an issue's labels, type, and
 * assignee as they are now.
 */
export const ReportParams = z.object({
  from: DueDate.optional(),
  to: DueDate.optional(),
  label: z.string().trim().min(1).max(50).optional(),
  type: IssueType.optional(),
  assignee: z.union([z.literal('none'), UserId]).optional(),
  cycle: CycleRefInput.optional(),
  milestone: z.string().trim().min(1).max(255).optional(),
  unit: ReportUnit.optional(),
});
export type ReportParams = z.output<typeof ReportParams>;

export type DateRange = { from: string; to: string };

/**
 * The range a report covers: `to` defaults to today and `from` to the Monday 11 weeks before
 * `to`'s week, so the default is the current week and the 11 before it. Null with a reason when
 * the range runs backwards or is too long.
 */
export function resolveRange(
  params: Pick<ReportParams, 'from' | 'to'>,
  today: string,
): DateRange | { problem: string } {
  const to = params.to ?? today;
  const from = params.from ?? addDays(weekOf(to), -7 * (DEFAULT_WEEKS - 1));
  if (from > to) return { problem: '`from` must be on or before `to`.' };
  if (addDays(from, MAX_RANGE_DAYS - 1) < to) {
    return { problem: `A report covers at most ${MAX_RANGE_DAYS} days; choose a shorter range.` };
  }
  return { from, to };
}

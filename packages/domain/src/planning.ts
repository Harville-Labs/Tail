import { z } from 'zod';
import { isClosedCategory, type StatusCategory } from './status.ts';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar date with no time or time zone, like `2026-12-01`. */
export const DueDate = z.string().refine((text) => {
  const match = ISO_DATE.exec(text);
  if (!match) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}, 'must be a date like 2026-12-01');

/** Story points. Whole numbers only, since GitLab weight is a whole number. */
export const Estimate = z
  .number()
  .int('must be a whole number of points')
  .min(0, 'must not be negative')
  .max(1000, 'must be at most 1000');

export const MilestoneTitle = z.string().trim().min(1).max(255);
export const MilestoneDescription = z.string().max(65536);

export const MILESTONE_STATES = ['open', 'closed'] as const;
export const MilestoneState = z.enum(MILESTONE_STATES);
export type MilestoneState = z.infer<typeof MilestoneState>;

/** How many days ahead a due date counts as due soon. */
export const DUE_SOON_DAYS = 3;

/** The date `days` after a calendar date. */
export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export type DueState = 'overdue' | 'soon' | null;

/**
 * Whether something open with this due date is overdue (past it) or due soon (today or within
 * three days). Closed work is neither. `today` is the reader's calendar date.
 */
export function dueState(dueDate: string | null, closed: boolean, today: string): DueState {
  if (dueDate === null || closed) return null;
  if (dueDate < today) return 'overdue';
  if (dueDate <= addDays(today, DUE_SOON_DAYS)) return 'soon';
  return null;
}

export type Progress = {
  total: number;
  closed: number;
  /** Estimate totals, or null when no issue has an estimate. */
  points: { total: number; closed: number } | null;
};

/** Closed versus total issues, and the same for their estimates. */
export function progressOf(
  issues: readonly { category: StatusCategory; estimate: number | null }[],
): Progress {
  let closed = 0;
  let pointsTotal = 0;
  let pointsClosed = 0;
  let estimated = false;
  for (const issue of issues) {
    const done = isClosedCategory(issue.category);
    if (done) closed += 1;
    if (issue.estimate === null) continue;
    estimated = true;
    pointsTotal += issue.estimate;
    if (done) pointsClosed += issue.estimate;
  }
  return {
    total: issues.length,
    closed,
    points: estimated ? { total: pointsTotal, closed: pointsClosed } : null,
  };
}

/** The sum of the estimates, or null when none of them has one. */
export function sumEstimates(issues: readonly { estimate: number | null }[]): number | null {
  const estimates = issues.flatMap((issue) => (issue.estimate === null ? [] : [issue.estimate]));
  return estimates.length === 0 ? null : estimates.reduce((sum, n) => sum + n, 0);
}

export function formatPoints(points: number): string {
  return `${points} ${points === 1 ? 'pt' : 'pts'}`;
}

/** A due date as people read it, like `Dec 1, 2026`. */
export function formatDueDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

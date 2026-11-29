import {
  ISSUE_PRIORITIES,
  ISSUE_TYPES,
  type IssuePriority,
  type IssueType,
  issuePath,
  type ProjectStatus,
  parseIssueKey,
  TYPE_LABELS,
} from '@tail/domain';

export { TYPE_LABELS } from '@tail/domain';

export const PRIORITY_LABELS: Record<IssuePriority, string> = {
  none: 'No priority',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

export type Option<V extends string = string> = { value: V; label: string };

/** A project's statuses as picker options, in board order, valued by id. */
export function statusOptions(statuses: readonly ProjectStatus[]): Option[] {
  return statuses.map((s) => ({ value: s.id, label: s.name }));
}
export const PRIORITY_OPTIONS: Option<IssuePriority>[] = ISSUE_PRIORITIES.map((value) => ({
  value,
  label: PRIORITY_LABELS[value],
}));
export const TYPE_OPTIONS: Option<IssueType>[] = ISSUE_TYPES.map((value) => ({
  value,
  label: TYPE_LABELS[value],
}));

/** The page of the issue with this key, like `TAIL-12`. */
export function issueHref(key: string): string {
  const parsed = parseIssueKey(key);
  return parsed ? issuePath(parsed) : '/projects';
}

export function formatDate(date: Date): string {
  return date.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

/** "3 days ago", "just now"; `now` is passed in so the result is testable. */
export function formatRelative(date: Date, now: Date): string {
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
  }
  return 'just now';
}

import type { ReportName } from '@tail/domain';

export const REPORT_DESCRIPTIONS: Record<ReportName, string> = {
  burndown: 'Remaining work in a cycle against an even pace, and scope against completed work.',
  milestone: 'A milestone’s scope and closed work each day, up to its due date.',
  throughput: 'Issues completed each week, by type.',
  'cycle-time': 'How long issues take from first started, and from created, to completed.',
  flow: 'Issues in each status category each day.',
  intake: 'Feedback received each week, and how long issues wait in triage.',
};

/** Query keys a report page keeps in its URL. */
export const REPORT_QUERY_KEYS = [
  'from',
  'to',
  'label',
  'type',
  'assignee',
  'cycle',
  'milestone',
  'unit',
  'view',
] as const;
type QueryKey = (typeof REPORT_QUERY_KEYS)[number];

/** The page's query string, read only. */
export type ReportQuery = Pick<URLSearchParams, 'get'>;

/**
 * The search string for `current` with `changes` applied: a null or empty value removes the key,
 * and keys a report page doesn't use are dropped. Empty when nothing is left.
 */
export function reportSearch(
  current: ReportQuery,
  changes: Partial<Record<QueryKey, string | null>> = {},
): string {
  const next = new URLSearchParams();
  for (const key of REPORT_QUERY_KEYS) {
    const value = key in changes ? changes[key] : current.get(key);
    if (value) next.set(key, value);
  }
  const text = next.toString();
  return text ? `?${text}` : '';
}

/** A UTC calendar date as a Date at its midnight, for time scales. */
export const dayDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** A date as a chart axis or tooltip shows it, like `Nov 2`, read in UTC. */
export function formatDay(date: Date | string): string {
  const at = typeof date === 'string' ? dayDate(date) : date;
  return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** A file name for a chart's CSV, like `TAIL-throughput-issues-completed-per-week.csv`. */
export function csvFilename(project: string, report: ReportName, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${project}-${report}-${slug}.csv`;
}

/** A number of days as text, like `2.5 days`. */
export function formatDays(days: number | null): string {
  if (days === null) return '–';
  const rounded = Math.round(days * 10) / 10;
  return `${rounded} ${rounded === 1 ? 'day' : 'days'}`;
}

/** At most `max` evenly spaced values for an axis, always keeping the first. */
export function spacedTicks<T>(values: readonly T[], max = 8): T[] {
  const step = Math.max(1, Math.ceil(values.length / max));
  return values.filter((_, i) => i % step === 0);
}

/** Whole-number ticks for an axis that counts issues or points. */
export function wholeTicks(scale: { ticks?: (count?: number) => number[] }): number[] {
  return (scale.ticks?.() ?? []).filter(Number.isInteger);
}

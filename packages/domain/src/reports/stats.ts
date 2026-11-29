import { utcToday, weekdayOnOrBefore } from '../cycles.ts';
import { addDays } from '../planning.ts';

const DAY_MS = 86_400_000;

/** Epoch milliseconds at the start of a UTC calendar date. */
export function startOfDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

/** The last millisecond of a UTC calendar date. */
export function endOfDay(date: string): number {
  return startOfDay(date) + DAY_MS - 1;
}

/** The UTC calendar date an instant falls on. */
export function dayOf(at: number): string {
  return utcToday(new Date(at));
}

/** The Monday that starts the UTC week holding `date`. */
export function weekOf(date: string): string {
  return weekdayOnOrBefore(date, 1);
}

/** Every date from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** The Monday of every week that overlaps `from` to `to`. */
export function weeksBetween(from: string, to: string): string[] {
  const weeks: string[] = [];
  for (let week = weekOf(from); week <= to; week = addDays(week, 7)) weeks.push(week);
  return weeks;
}

/** A span in days, kept to two decimals. */
export function durationDays(start: number, end: number): number {
  return round((end - start) / DAY_MS);
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The `p`th quantile (0 to 1) by linear interpolation between the two nearest ranks, the method
 * spreadsheets call PERCENTILE.INC. Null for no values.
 */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (sorted.length - 1) * Math.min(1, Math.max(0, p));
  const low = Math.floor(rank);
  const lower = sorted[low] ?? 0;
  const upper = sorted[Math.min(low + 1, sorted.length - 1)] ?? lower;
  return round(lower + (upper - lower) * (rank - low));
}

export const median = (values: readonly number[]) => percentile(values, 0.5);

/** Day ranges for duration histograms; each holds `min <= days < max`. */
export const DURATION_BUCKETS = [
  { label: 'Under 1 day', min: 0, max: 1 },
  { label: '1–2 days', min: 1, max: 2 },
  { label: '2–3 days', min: 2, max: 3 },
  { label: '3–5 days', min: 3, max: 5 },
  { label: '5–8 days', min: 5, max: 8 },
  { label: '8–13 days', min: 8, max: 13 },
  { label: '13–21 days', min: 13, max: 21 },
  { label: '21–34 days', min: 21, max: 34 },
  { label: '34 days or more', min: 34, max: null },
] as const;

export type HistogramBucket = { bucket: string; min: number; max: number | null; count: number };

export function histogram(days: readonly number[]): HistogramBucket[] {
  return DURATION_BUCKETS.map(({ label, min, max }) => ({
    bucket: label,
    min,
    max,
    count: days.filter((d) => d >= min && (max === null || d < max)).length,
  }));
}

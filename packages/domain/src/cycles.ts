import { z } from 'zod';
import { addDays } from './planning.ts';
import { isClosedCategory, type StatusCategory } from './status.ts';

/** ISO weekdays: 1 is Monday, 7 is Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const Weekday = z
  .number()
  .int()
  .min(1, 'must be a weekday from 1 (Monday) to 7 (Sunday)')
  .max(7, 'must be a weekday from 1 (Monday) to 7 (Sunday)');
export type Weekday = z.infer<typeof Weekday>;

export const WEEKDAY_LABELS: Record<(typeof WEEKDAYS)[number], string> = {
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
  7: 'Sunday',
};

export const CycleSettingsFields = z.object({
  enabled: z.boolean(),
  lengthWeeks: z.number().int().min(1, 'must be 1 to 4 weeks').max(4, 'must be 1 to 4 weeks'),
  startWeekday: Weekday,
  upcoming: z.number().int().min(1, 'must be 1 to 6 cycles').max(6, 'must be 1 to 6 cycles'),
  cooldownDays: z.number().int().min(0, 'must be 0 to 14 days').max(14, 'must be 0 to 14 days'),
});
export type CycleSettings = z.infer<typeof CycleSettingsFields>;

/** What a project has before anyone opens Settings → Cycles: off, two weeks from Monday. */
export const DEFAULT_CYCLE_SETTINGS: CycleSettings = {
  enabled: false,
  lengthWeeks: 2,
  startWeekday: 1,
  upcoming: 2,
  cooldownDays: 0,
};

export const CycleName = z.string().trim().max(80);

/** A cycle's place in the calendar. Both dates are inclusive calendar dates in UTC. */
export type CycleDates = { number: number; startDate: string; endDate: string };

export type CycleState = 'past' | 'current' | 'upcoming';

/** The instance's calendar date: `now` in UTC, like `2026-11-29`. */
export function utcToday(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function weekdayOf(date: string): Weekday {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

/** The latest date on or before `date` that falls on `weekday`. */
export function weekdayOnOrBefore(date: string, weekday: Weekday): string {
  return addDays(date, -((weekdayOf(date) - weekday + 7) % 7));
}

/** The earliest date on or after `date` that falls on `weekday`. */
export function weekdayOnOrAfter(date: string, weekday: Weekday): string {
  return addDays(date, (weekday - weekdayOf(date) + 7) % 7);
}

export function cycleState(cycle: Omit<CycleDates, 'number'>, today: string): CycleState {
  if (cycle.endDate < today) return 'past';
  if (cycle.startDate > today) return 'upcoming';
  return 'current';
}

/** The cycle whose dates contain `today`, if any. */
export function currentCycle<C extends Omit<CycleDates, 'number'>>(
  cycles: readonly C[],
  today: string,
): C | undefined {
  return cycles.find((cycle) => cycleState(cycle, today) === 'current');
}

/** Days from `today` to the cycle's last day, counting both; 0 once it has ended. */
export function daysLeft(cycle: Pick<CycleDates, 'endDate'>, today: string): number {
  const ms = Date.parse(`${cycle.endDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000) + 1);
}

/**
 * The cycle after `last`. It starts on the first start weekday at least `cooldownDays` after
 * `last` ends, so a cooldown that isn't a whole number of weeks rounds up to the weekday. With
 * no `last`, or when that cycle would already be over by `today`, it starts on the latest start
 * weekday on or before `today` instead, so turning cycles back on never fills in past cycles.
 */
export function nextCycle(
  settings: CycleSettings,
  last: CycleDates | undefined,
  today: string,
): CycleDates {
  const days = settings.lengthWeeks * 7;
  const fromToday = weekdayOnOrBefore(today, settings.startWeekday);
  let startDate = fromToday;
  if (last) {
    const afterLast = weekdayOnOrAfter(
      addDays(last.endDate, 1 + settings.cooldownDays),
      settings.startWeekday,
    );
    startDate = addDays(afterLast, days - 1) < today ? fromToday : afterLast;
  }
  return { number: (last?.number ?? 0) + 1, startDate, endDate: addDays(startDate, days - 1) };
}

/**
 * The cycles to create so the project has `settings.upcoming` cycles starting after `today`,
 * and the current one when today isn't in a cooldown. Running it again on what it returned
 * plans nothing.
 */
export function planCycles(
  settings: CycleSettings,
  existing: readonly CycleDates[],
  today: string,
): CycleDates[] {
  if (!settings.enabled) return [];
  const all = [...existing].sort((a, b) => a.number - b.number);
  const planned: CycleDates[] = [];
  for (;;) {
    const upcoming = all.filter((cycle) => cycle.startDate > today).length;
    const reachesToday = all.some((cycle) => cycle.endDate >= today);
    if (reachesToday && upcoming >= settings.upcoming) return planned;
    const next = nextCycle(settings, all.at(-1), today);
    planned.push(next);
    all.push(next);
  }
}

/** How many issues, and their estimate total; points are null when none has an estimate. */
export type Tally = { issues: number; points: number | null };

const TallySchema = z.object({
  issues: z.number().int().min(0),
  points: z.number().int().min(0).nullable(),
});
export const CycleStatsSchema = z.object({
  scopeAtStart: TallySchema,
  added: TallySchema,
  completed: TallySchema,
  carriedOver: TallySchema,
});

/** The numbers an ended cycle keeps. */
export type CycleStats = z.infer<typeof CycleStatsSchema>;

export type CycleMember = {
  issueId: string;
  category: StatusCategory;
  estimate: number | null;
  /** Whether it was in the cycle when the cycle started. */
  atStart: boolean;
};

/**
 * What a cycle ends with. Scope at start counts the issues it started with, even ones taken out
 * since; added counts those still in it that joined later; completed counts those in a
 * Completed status; carried over counts the open ones, which move on to the next cycle.
 */
export function cycleStats(
  members: readonly CycleMember[],
  startedWith: readonly { estimate: number | null }[],
): CycleStats {
  const estimated = [...members, ...startedWith].some((m) => m.estimate !== null);
  const tally = (group: readonly { estimate: number | null }[]): Tally => ({
    issues: group.length,
    points: estimated ? group.reduce((sum, m) => sum + (m.estimate ?? 0), 0) : null,
  });
  return {
    scopeAtStart: tally(startedWith),
    added: tally(members.filter((m) => !m.atStart)),
    completed: tally(members.filter((m) => m.category === 'completed')),
    carriedOver: tally(members.filter((m) => !isClosedCategory(m.category))),
  };
}

/** One day of a cycle, for burndown and burnup charts: its scope and what was completed. */
export type CycleDay = { date: string; scope: Tally; completed: Tally };

/** A cycle's scope and completed work as it stands, from the issues in it now. */
export function dayTally(
  members: readonly { category: StatusCategory; estimate: number | null }[],
): Omit<CycleDay, 'date'> {
  const estimated = members.some((m) => m.estimate !== null);
  const tally = (group: readonly { estimate: number | null }[]): Tally => ({
    issues: group.length,
    points: estimated ? group.reduce((sum, m) => sum + (m.estimate ?? 0), 0) : null,
  });
  return {
    scope: tally(members),
    completed: tally(members.filter((m) => m.category === 'completed')),
  };
}

/** Issues and points by status category, for a cycle's progress. */
export function tallyByCategory(
  issues: readonly { category: StatusCategory; estimate: number | null }[],
): Partial<Record<StatusCategory, Tally>> {
  const estimated = issues.some((issue) => issue.estimate !== null);
  const out: Partial<Record<StatusCategory, Tally>> = {};
  for (const issue of issues) {
    const tally = out[issue.category] ?? { issues: 0, points: estimated ? 0 : null };
    tally.issues += 1;
    if (tally.points !== null) tally.points += issue.estimate ?? 0;
    out[issue.category] = tally;
  }
  return out;
}

/** A cycle as people name it: `Cycle 12`, or `Cycle 12: Launch prep` when it has a name. */
export function cycleLabel(cycle: { number: number; name: string }): string {
  return cycle.name ? `Cycle ${cycle.number}: ${cycle.name}` : `Cycle ${cycle.number}`;
}

/**
 * How callers name a cycle: `current`, its number, or its id. A number given as text, like
 * `"12"`, is a number.
 */
export const CycleRefInput = z.union([
  z.literal('current'),
  z.number().int().positive(),
  z
    .string()
    .trim()
    .regex(/^[1-9][0-9]{0,8}$/)
    .transform(Number),
  z.uuid(),
]);
export type CycleRefInput = z.output<typeof CycleRefInput>;

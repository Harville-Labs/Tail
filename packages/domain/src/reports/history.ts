import { z } from 'zod';
import type { IssueType, Source } from '../issue.ts';
import { StatusCategory } from '../status.ts';

/**
 * What a report knows about one issue: when it was created, its fields now, and the `changes`
 * object of each `issue.updated` event, oldest first, exactly as stored.
 */
export type IssueFacts = {
  id: string;
  type: IssueType;
  source: Source;
  createdAt: Date;
  category: StatusCategory;
  milestoneId: string | null;
  estimate: number | null;
  events: readonly { at: Date; changes: unknown }[];
};

/** A field's value from `at` (epoch milliseconds) until the next step. */
export type Step<T> = { at: number; value: T };

/** An issue's status category, milestone, and estimate over time, each starting at creation. */
export type IssueHistory = {
  id: string;
  type: IssueType;
  source: Source;
  createdAt: number;
  category: Step<StatusCategory>[];
  milestone: Step<string | null>[];
  estimate: Step<number | null>[];
};

/**
 * Status names from before projects had their own statuses (migration 0015). Events recorded
 * then store the name as a string; newer ones store an `{ id, name, category }` snapshot.
 */
const LEGACY_STATUS_CATEGORIES: Record<string, StatusCategory> = {
  triage: 'triage',
  backlog: 'backlog',
  todo: 'unstarted',
  in_progress: 'started',
  in_review: 'review',
  done: 'completed',
  canceled: 'canceled',
};

const StatusSnapshot = z.object({ category: StatusCategory });
const MilestoneSnapshot = z.object({ id: z.string() }).nullable();
const EstimateValue = z.number().int().min(0).nullable();
const Change = z.object({ from: z.unknown(), to: z.unknown() });
const Changes = z.object({ status: Change, milestone: Change, estimate: Change }).partial();

/** The category a status change recorded, in either stored shape; null when it can't tell. */
export function statusCategoryOf(value: unknown): StatusCategory | null {
  if (typeof value === 'string') return LEGACY_STATUS_CATEGORIES[value] ?? null;
  const parsed = StatusSnapshot.safeParse(value);
  return parsed.success ? parsed.data.category : null;
}

function milestoneIdOf(value: unknown): string | null | undefined {
  const parsed = MilestoneSnapshot.safeParse(value);
  return parsed.success ? (parsed.data?.id ?? null) : undefined;
}

function estimateOf(value: unknown): number | null | undefined {
  const parsed = EstimateValue.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

type FieldChange<T> = { at: number; from: T; to: T };

/**
 * Builds one field's steps: the value at creation is the first change's `from`, or the current
 * value when the field never changed. A change whose values can't be read is skipped.
 */
function timeline<T>(createdAt: number, current: T, changes: readonly FieldChange<T>[]): Step<T>[] {
  const first = changes[0];
  const steps: Step<T>[] = [{ at: createdAt, value: first ? first.from : current }];
  for (const change of changes)
    steps.push({ at: Math.max(createdAt, change.at), value: change.to });
  return steps;
}

function fieldChanges<T>(
  events: readonly { at: number; changes: z.infer<typeof Changes> }[],
  field: keyof z.infer<typeof Changes>,
  read: (value: unknown) => T | undefined,
): FieldChange<T>[] {
  return events.flatMap(({ at, changes }) => {
    const change = changes[field];
    if (!change) return [];
    const from = read(change.from);
    const to = read(change.to);
    return from === undefined || to === undefined ? [] : [{ at, from, to }];
  });
}

const readCategory = (value: unknown) => statusCategoryOf(value) ?? undefined;

export function historyOf(facts: IssueFacts): IssueHistory {
  const createdAt = facts.createdAt.getTime();
  const events = facts.events
    .map((event) => ({ at: event.at.getTime(), parsed: Changes.safeParse(event.changes) }))
    .flatMap(({ at, parsed }) => (parsed.success ? [{ at, changes: parsed.data }] : []))
    .sort((a, b) => a.at - b.at);
  return {
    id: facts.id,
    type: facts.type,
    source: facts.source,
    createdAt,
    category: timeline(createdAt, facts.category, fieldChanges(events, 'status', readCategory)),
    milestone: timeline(
      createdAt,
      facts.milestoneId,
      fieldChanges(events, 'milestone', milestoneIdOf),
    ),
    estimate: timeline(createdAt, facts.estimate, fieldChanges(events, 'estimate', estimateOf)),
  };
}

/** The value at `at`, or undefined before the issue existed. */
export function valueAt<T>(steps: readonly Step<T>[], at: number): T | undefined {
  let value: T | undefined;
  for (const step of steps) {
    if (step.at > at) break;
    value = step.value;
  }
  return value;
}

/**
 * When the issue was last completed: the start of its final run in the `completed` category.
 * Null when it isn't completed now, so a reopened issue counts only once it is finished again.
 */
export function completedAt(history: IssueHistory): number | null {
  const steps = history.category;
  if (steps.at(-1)?.value !== 'completed') return null;
  let index = steps.length - 1;
  while (index > 0 && steps[index - 1]?.value === 'completed') index -= 1;
  return steps[index]?.at ?? null;
}

/**
 * When work on the issue started: the first time it entered `started`, or `review` for an issue
 * that went straight to review. Null when it never did.
 */
export function startedAt(history: IssueHistory): number | null {
  const step = history.category.find((s) => s.value === 'started' || s.value === 'review');
  return step?.at ?? null;
}

/** Each stretch the issue spent in a `triage` status; `end` is null while it still waits. */
export function triageStays(history: IssueHistory): { start: number; end: number | null }[] {
  const stays: { start: number; end: number | null }[] = [];
  let start: number | null = null;
  for (const step of history.category) {
    if (step.value === 'triage' && start === null) start = step.at;
    if (step.value !== 'triage' && start !== null) {
      stays.push({ start, end: step.at });
      start = null;
    }
  }
  if (start !== null) stays.push({ start, end: null });
  return stays;
}

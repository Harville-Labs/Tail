import { z } from 'zod';
import { CycleRefInput } from './cycles.ts';
import type { CycleId, LabelId, MilestoneId, StatusId } from './ids.ts';
import { IssueId, UserId } from './ids.ts';
import { IssuePriority, IssueType } from './issue.ts';
import { DueDate, Estimate } from './planning.ts';

/** The most issues one bulk action may change. A query matching more is refused, not cut. */
export const BULK_LIMIT = 1000;

const LabelRefs = z.array(z.string().trim().min(1).max(64)).min(1).max(20);

/** What a bulk action changes, as a caller names it. Names resolve against the project. */
export const BulkChanges = z
  .strictObject({
    /** A status id or name. */
    status: z.string().trim().min(1).max(64).optional(),
    priority: IssuePriority.optional(),
    type: IssueType.optional(),
    assigneeId: UserId.nullable().optional(),
    /** Label ids or names. */
    addLabels: LabelRefs.optional(),
    removeLabels: LabelRefs.optional(),
    /** A milestone id or title; null removes it. */
    milestone: z.string().trim().min(1).max(255).nullable().optional(),
    dueDate: DueDate.nullable().optional(),
    estimate: Estimate.nullable().optional(),
    parentId: IssueId.nullable().optional(),
    /** `current`, a cycle number, or a cycle id; null takes the issues out of their cycle. */
    cycle: CycleRefInput.nullable().optional(),
  })
  .refine((c) => Object.values(c).some((v) => v !== undefined), 'Choose at least one change.');
export type BulkChanges = z.infer<typeof BulkChanges>;

/** The fields a bulk action can change, as one issue holds them. */
export type BulkFields = {
  statusId: StatusId;
  priority: IssuePriority;
  type: IssueType;
  assigneeId: UserId | null;
  labelIds: LabelId[];
  milestoneId: MilestoneId | null;
  dueDate: string | null;
  estimate: number | null;
  parentId: IssueId | null;
  cycleId: CycleId | null;
};

export const SCALAR_FIELDS = [
  'statusId',
  'priority',
  'type',
  'assigneeId',
  'milestoneId',
  'dueDate',
  'estimate',
  'parentId',
  'cycleId',
] as const;
type Scalar = (typeof SCALAR_FIELDS)[number];

/** Bulk changes with every name resolved to an id. */
export type ResolvedChanges = { [K in Scalar]?: BulkFields[K] } & {
  addLabelIds?: LabelId[];
  removeLabelIds?: LabelId[];
};

/** What a bulk action did to one issue: each changed field's old and new value. */
export type FieldDiff = { [K in Scalar]?: { from: BulkFields[K]; to: BulkFields[K] } } & {
  labels?: { added: LabelId[]; removed: LabelId[] };
};

function setDiff<K extends Scalar>(
  diff: FieldDiff,
  field: K,
  from: BulkFields[K],
  to: BulkFields[K],
) {
  (diff as Record<K, { from: BulkFields[K]; to: BulkFields[K] }>)[field] = { from, to };
}

/** The labels after adding and removing; removing wins when a label is in both. */
export function nextLabels(
  current: readonly LabelId[],
  add: readonly LabelId[] = [],
  remove: readonly LabelId[] = [],
): LabelId[] {
  const out = [...current, ...add.filter((id) => !current.includes(id))];
  return [...new Set(out)].filter((id) => !remove.includes(id));
}

/** The fields `changes` would change on an issue holding `current`, and nothing else. */
export function planIssue(current: BulkFields, changes: ResolvedChanges): FieldDiff {
  const diff: FieldDiff = {};
  for (const field of SCALAR_FIELDS) {
    const to = changes[field];
    if (to !== undefined && to !== current[field]) setDiff(diff, field, current[field], to);
  }
  const after = nextLabels(current.labelIds, changes.addLabelIds, changes.removeLabelIds);
  const added = after.filter((id) => !current.labelIds.includes(id));
  const removed = current.labelIds.filter((id) => !after.includes(id));
  if (added.length > 0 || removed.length > 0) diff.labels = { added, removed };
  return diff;
}

export function isEmptyDiff(diff: FieldDiff): boolean {
  return Object.keys(diff).length === 0;
}

/**
 * The changes that undo `diff` on an issue now holding `current`. A field someone changed again
 * since is left alone, so undo never overwrites a newer edit; a label goes back only where it
 * still is (or still isn't).
 */
export function undoChanges(current: BulkFields, diff: FieldDiff): ResolvedChanges {
  const changes: ResolvedChanges = {};
  for (const field of SCALAR_FIELDS) {
    const change = diff[field];
    if (change && current[field] === change.to) {
      (changes as Record<Scalar, unknown>)[field] = change.from;
    }
  }
  if (diff.labels) {
    const addBack = diff.labels.removed.filter((id) => !current.labelIds.includes(id));
    const takeOff = diff.labels.added.filter((id) => current.labelIds.includes(id));
    if (addBack.length > 0) changes.addLabelIds = addBack;
    if (takeOff.length > 0) changes.removeLabelIds = takeOff;
  }
  return changes;
}

export const BULK_OUTCOMES = ['changed', 'unchanged', 'skipped'] as const;
export type BulkOutcome = (typeof BULK_OUTCOMES)[number];

/** Why an issue was skipped, in a few words: "no permission", "not in this project". */
export type SkipReason = string;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * One line for the result of a bulk action: "Moved 23 issues to Done; 2 skipped: no
 * permission". `phrases` describe the change, like "priority to High" or "added label bug".
 */
export function describeBulkResult(input: {
  kind: 'update' | 'delete' | 'undo';
  changed: number;
  /** The new status's name, when the action changed only the status. */
  movedTo?: string | undefined;
  phrases: readonly string[];
  skipped: readonly SkipReason[];
}): string {
  const issues = plural(input.changed, 'issue');
  let head: string;
  if (input.kind === 'delete') head = `Deleted ${issues}`;
  else if (input.kind === 'undo') head = `Undid the change on ${issues}`;
  else if (input.movedTo !== undefined) head = `Moved ${issues} to ${input.movedTo}`;
  else head = `Updated ${issues}${input.phrases.length ? `: ${input.phrases.join(', ')}` : ''}`;
  if (input.skipped.length === 0) return head;
  const counts = new Map<SkipReason, number>();
  for (const reason of input.skipped) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  const reasons = [...counts].map(([reason, n]) => (counts.size === 1 ? reason : `${n} ${reason}`));
  return `${head}; ${input.skipped.length} skipped: ${reasons.join(', ')}`;
}

/** The phrase for a bulk action in an inbox entry or email: "changed 23 issues: status to Done". */
export function describeBulkChange(count: number, phrases: readonly string[]): string {
  const issues = plural(count, 'issue');
  return phrases.length ? `changed ${issues}: ${phrases.join(', ')}` : `changed ${issues}`;
}

/**
 * One recipient per person across every event of a bulk action: the strongest reason they had
 * for any event, by `order`, and the first event that concerned them, which the summary hangs on.
 */
export function groupRecipients<E, R extends string>(
  events: readonly { eventId: E; recipients: readonly { userId: UserId; reason: R }[] }[],
  order: readonly R[],
): { userId: UserId; reason: R; eventId: E }[] {
  const grouped = new Map<UserId, { userId: UserId; reason: R; eventId: E }>();
  for (const { eventId, recipients } of events) {
    for (const { userId, reason } of recipients) {
      const seen = grouped.get(userId);
      if (!seen) grouped.set(userId, { userId, reason, eventId });
      else if (order.indexOf(reason) < order.indexOf(seen.reason)) seen.reason = reason;
    }
  }
  return [...grouped.values()];
}

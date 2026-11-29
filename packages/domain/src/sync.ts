import { z } from 'zod';
import { DueDate, Estimate } from './planning.ts';

export const SYNC_STATES = ['open', 'closed'] as const;
export const SyncState = z.enum(SYNC_STATES);
export type SyncState = z.infer<typeof SyncState>;

/** Why a closed issue was closed: done, or closed without doing it. */
export const CLOSE_REASONS = ['completed', 'not_planned'] as const;
export const CloseReason = z.enum(CLOSE_REASONS);
export type CloseReason = z.infer<typeof CloseReason>;

export function normalizeLabels(names: readonly string[]): string[] {
  return [...new Set(names)].sort();
}

/**
 * The fields sync keeps equal on both sides. Fields added after links were first stored default
 * to null, so an older base snapshot still parses.
 */
export const SyncedFields = z.object({
  title: z.string(),
  body: z.string(),
  state: SyncState,
  /** Null while open, and for a close whose reason is unknown. */
  closeReason: CloseReason.nullable().default(null),
  labels: z.array(z.string()).transform(normalizeLabels),
  /** The milestone's title; milestones match by title on each side. */
  milestone: z.string().nullable().default(null),
  dueDate: DueDate.nullable().default(null),
  estimate: Estimate.nullable().default(null),
});
export type SyncedFields = z.infer<typeof SyncedFields>;
export type SyncedField = keyof SyncedFields;

/**
 * Fields a provider may not have. A provider leaves out a field it doesn't carry: GitHub issues
 * have no due date or estimate, and GitLab has no close reason, and weight only on paid tiers.
 */
export const OPTIONAL_SYNCED_FIELDS = ['closeReason', 'dueDate', 'estimate'] as const;
export const OptionalSyncedField = z.enum(OPTIONAL_SYNCED_FIELDS);
export type OptionalSyncedField = z.infer<typeof OptionalSyncedField>;

/** The synced fields as a provider reports them, without the ones it doesn't carry. */
export type RemoteFields = Omit<SyncedFields, OptionalSyncedField> &
  Partial<Pick<SyncedFields, OptionalSyncedField>>;

export type SyncSide = { fields: SyncedFields; updatedAt: Date };
export type RemoteSide = { fields: RemoteFields; updatedAt: Date };

export type FieldConflict<T> = {
  [F in keyof T]: { field: F; local: T[F]; remote: T[F]; winner: 'local' | 'remote' };
}[keyof T];

export type SyncConflict = FieldConflict<SyncedFields>;

export type RecordMerge<T> = {
  toLocal: Partial<T>;
  toRemote: Partial<T>;
  nextBase: T;
  conflicts: FieldConflict<T>[];
};

export type MergeResult = RecordMerge<SyncedFields>;

type FieldOutcome<T> =
  | { kind: 'same'; value: T }
  | { kind: 'local'; value: T }
  | { kind: 'remote'; value: T }
  | { kind: 'conflict'; value: T; winner: 'local' | 'remote' };

function mergeField<T>(
  base: T,
  local: T,
  remote: T,
  equal: (a: T, b: T) => boolean,
  localWinsTies: boolean,
): FieldOutcome<T> {
  const localChanged = !equal(local, base);
  const remoteChanged = !equal(remote, base);
  if (!localChanged && !remoteChanged) return { kind: 'same', value: base };
  if (localChanged && !remoteChanged) return { kind: 'local', value: local };
  if (!localChanged && remoteChanged) return { kind: 'remote', value: remote };
  if (equal(local, remote)) return { kind: 'same', value: local };
  return localWinsTies
    ? { kind: 'conflict', value: local, winner: 'local' }
    : { kind: 'conflict', value: remote, winner: 'remote' };
}

export type FieldEquality<T> = { [F in keyof T]: (a: T[F], b: T[F]) => boolean };

export const sameValue = <T>(a: T, b: T): boolean => a === b;
const sameLabels = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((name, i) => name === b[i]);

/**
 * Three-way merge of one record, field by field (ADR 0002). A field changed on one side takes
 * that side's value; a field changed on both sides to different values takes the side with the
 * later `updatedAt`, and Tail wins an exact tie. A field missing from the remote is one the
 * provider doesn't carry: Tail keeps its value, nothing is sent, and it is never a conflict.
 */
export function mergeRecord<T extends Record<string, unknown>>(
  equality: FieldEquality<T>,
  base: T,
  local: { fields: T; updatedAt: Date },
  remote: { fields: Partial<T>; updatedAt: Date },
): RecordMerge<T> {
  const localWins = local.updatedAt.getTime() >= remote.updatedAt.getTime();
  const result: RecordMerge<T> = {
    toLocal: {},
    toRemote: {},
    nextBase: { ...base },
    conflicts: [],
  };
  for (const field of Object.keys(equality) as (keyof T)[]) {
    const carried = remote.fields[field] !== undefined;
    const remoteValue = carried ? (remote.fields[field] as T[keyof T]) : base[field];
    const outcome = mergeField(
      base[field],
      local.fields[field],
      remoteValue,
      equality[field],
      localWins,
    );
    result.nextBase[field] = outcome.value;
    if (!carried || outcome.kind === 'same') continue;
    const localTakes =
      outcome.kind === 'remote' || (outcome.kind === 'conflict' && outcome.winner === 'remote');
    if (localTakes) result.toLocal[field] = outcome.value;
    else result.toRemote[field] = outcome.value;
    if (outcome.kind === 'conflict') {
      result.conflicts.push({
        field,
        local: local.fields[field],
        remote: remoteValue,
        winner: outcome.winner,
      } as FieldConflict<T>);
    }
  }
  return result;
}

const ISSUE_EQUALITY: FieldEquality<SyncedFields> = {
  title: sameValue,
  body: sameValue,
  state: sameValue,
  closeReason: sameValue,
  labels: sameLabels,
  milestone: sameValue,
  dueDate: sameValue,
  estimate: sameValue,
};

function sortedLabels<T extends { labels: readonly string[] }>(fields: T): T {
  return { ...fields, labels: normalizeLabels(fields.labels) };
}

/**
 * Merges an issue's synced fields. An open issue has no close reason, so when the merged state
 * is open the close reason is dropped from both sides; a provider clears it on reopen.
 */
export function merge(base: SyncedFields, local: SyncSide, remote: RemoteSide): MergeResult {
  const result = mergeRecord(
    ISSUE_EQUALITY,
    sortedLabels(base),
    { fields: sortedLabels(local.fields), updatedAt: local.updatedAt },
    { fields: sortedLabels(remote.fields), updatedAt: remote.updatedAt },
  );
  if (result.nextBase.state === 'open') {
    result.nextBase.closeReason = null;
    delete result.toLocal.closeReason;
    delete result.toRemote.closeReason;
    result.conflicts = result.conflicts.filter((conflict) => conflict.field !== 'closeReason');
  }
  return result;
}

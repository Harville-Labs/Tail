import { z } from 'zod';
import { IssueRef, normalizeRefs } from './hierarchy.ts';
import {
  type FieldConflict,
  type FieldEquality,
  mergeRecord,
  type OptionalSyncedField,
  type RecordMerge,
  sameValue,
} from './sync.ts';

/**
 * The relations sync keeps in step, as references to provider issues: the parent, and the
 * issues this one is blocked by. Each relation is synced on one end only, the child or the
 * blocked issue, so it is written once. A base saved before relations synced reads as none.
 */
export const SyncedRelations = z.object({
  parent: IssueRef.nullable().default(null),
  blockedBy: z.array(IssueRef).default([]).transform(normalizeRefs),
});
export type SyncedRelations = z.infer<typeof SyncedRelations>;
export type SyncedRelation = keyof SyncedRelations;

/**
 * What an integration can remember a provider refused: an optional field, a relation, or
 * deleting issues.
 */
export type UnsupportedField = OptionalSyncedField | SyncedRelation | 'issue.delete';

/**
 * One side's relations. A relation that side couldn't read, or that the provider doesn't
 * support, is left out and counts as unchanged from the base.
 */
export type RelationSyncSide = { relations: Partial<SyncedRelations>; updatedAt: Date };

export type RelationConflict = FieldConflict<SyncedRelations>;
export type RelationMergeResult = RecordMerge<SyncedRelations>;

const sameRefs = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((ref, i) => ref === b[i]);

const RELATION_EQUALITY: FieldEquality<SyncedRelations> = {
  parent: sameValue,
  blockedBy: sameRefs,
};

/** One side's relations with the ones it left out read as the base, so they count as unchanged. */
function filled(base: SyncedRelations, side: Partial<SyncedRelations>): SyncedRelations {
  return {
    parent: side.parent === undefined ? base.parent : side.parent,
    blockedBy: normalizeRefs(side.blockedBy ?? base.blockedBy),
  };
}

/**
 * The three-way merge of ADR 0002 for relations, through `mergeRecord`. A relation a side
 * didn't read or doesn't support takes the base's value on that side, so the other side's
 * change still goes through and nothing is undone.
 */
export function mergeRelations(
  base: SyncedRelations,
  local: RelationSyncSide,
  remote: RelationSyncSide,
): RelationMergeResult {
  const start = { ...base, blockedBy: normalizeRefs(base.blockedBy) };
  return mergeRecord(
    RELATION_EQUALITY,
    start,
    { fields: filled(start, local.relations), updatedAt: local.updatedAt },
    { fields: filled(start, remote.relations), updatedAt: remote.updatedAt },
  );
}

/** What to change on the provider to move its blockers from `current` to `next`. */
export function refChanges(
  current: readonly string[],
  next: readonly string[],
): { add: string[]; remove: string[] } {
  const have = new Set(current);
  const want = new Set(next);
  return {
    add: [...want].filter((ref) => !have.has(ref)),
    remove: [...have].filter((ref) => !want.has(ref)),
  };
}

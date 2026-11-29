import { z } from 'zod';
import { DueDate, MilestoneState } from './planning.ts';
import { type FieldEquality, mergeRecord, type RecordMerge, sameValue } from './sync.ts';

/**
 * The fields of a milestone sync keeps equal on both sides. Each repository has its own copy of
 * a milestone, linked to one Tail milestone with its own base.
 */
export const MilestoneFields = z.object({
  title: z.string(),
  description: z.string(),
  dueDate: DueDate.nullable(),
  state: MilestoneState,
});
export type MilestoneFields = z.infer<typeof MilestoneFields>;

export type MilestoneSide = { fields: MilestoneFields; updatedAt: Date };

const MILESTONE_EQUALITY: FieldEquality<MilestoneFields> = {
  title: sameValue,
  description: sameValue,
  dueDate: sameValue,
  state: sameValue,
};

/** Three-way merge of a milestone's fields against the base its link stores (ADR 0002). */
export function mergeMilestone(
  base: MilestoneFields,
  local: MilestoneSide,
  remote: MilestoneSide,
): RecordMerge<MilestoneFields> {
  return mergeRecord(MILESTONE_EQUALITY, base, local, remote);
}

import { z } from 'zod';
import { type FieldEquality, mergeRecord, type RecordMerge, sameValue } from './sync.ts';

export const LabelName = z.string().trim().min(1).max(50);
export const LabelColor = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'must be a hex color like #6e56cf')
  .transform((c) => c.toLowerCase());
/** GitHub refuses a label description over 100 characters. */
export const LabelDescription = z.string().trim().max(100);

/**
 * The fields of a label sync keeps equal on both sides. Issues name their labels, so a label
 * links to its copy in each repository and a rename stays a rename.
 */
export const LabelFields = z.object({
  name: z.string(),
  color: LabelColor,
  description: z.string(),
});
export type LabelFields = z.infer<typeof LabelFields>;

const LABEL_EQUALITY: FieldEquality<LabelFields> = {
  name: sameValue,
  color: sameValue,
  description: sameValue,
};

const EPOCH = new Date(0);

/**
 * Three-way merge of a label's fields against the base its link stores (ADR 0002). Providers keep
 * no update time for labels, so Tail wins a field both sides changed.
 */
export function mergeLabel(
  base: LabelFields,
  local: LabelFields,
  remote: LabelFields,
): RecordMerge<LabelFields> {
  return mergeRecord(
    LABEL_EQUALITY,
    base,
    { fields: local, updatedAt: EPOCH },
    { fields: remote, updatedAt: EPOCH },
  );
}

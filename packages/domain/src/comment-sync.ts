import { z } from 'zod';
import { type FieldEquality, mergeRecord, type RecordMerge, sameValue } from './sync.ts';

/** What sync keeps equal between a Tail comment and its copy: the text. */
export const CommentFields = z.object({ body: z.string() });
export type CommentFields = z.infer<typeof CommentFields>;

const COMMENT_EQUALITY: FieldEquality<CommentFields> = { body: sameValue };

/**
 * Three-way merge of a linked comment against the base its link stores (ADR 0002). When both
 * sides edited it, the later edit wins, and Tail wins an exact tie.
 */
export function mergeComment(
  base: CommentFields,
  local: { fields: CommentFields; updatedAt: Date },
  remote: { fields: CommentFields; updatedAt: Date },
): RecordMerge<CommentFields> {
  return mergeRecord(COMMENT_EQUALITY, base, local, remote);
}

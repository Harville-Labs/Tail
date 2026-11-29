import { CommentId } from '@tail/domain';
import { UpdateCommentInput } from '@tail/server';
import { z } from 'zod';

export const CommentIdParam = z.object({ id: CommentId });

export const UpdateCommentBody = UpdateCommentInput.meta({
  id: 'UpdateComment',
  description: 'The new text. Markdown is supported.',
});

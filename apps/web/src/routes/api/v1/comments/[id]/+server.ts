import { deleteComment, updateComment } from '#lib/server/api/comment-resources.ts';
import { endpoint } from '#lib/server/api/route.ts';

export const PATCH = endpoint(updateComment);
export const DELETE = endpoint(deleteComment);

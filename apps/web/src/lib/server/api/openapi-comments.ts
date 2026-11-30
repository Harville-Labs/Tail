import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { CommentIdParam, UpdateCommentBody } from './comment-schemas.ts';
import { body, errors, ok, READ, WRITE } from './openapi-helpers.ts';
import { Comment } from './schemas.ts';

/** Editing and deleting one comment. */
export const commentPaths = {
  '/api/v1/comments/{id}': {
    patch: {
      operationId: 'updateComment',
      summary: 'Edit your comment',
      description:
        'Only the comment’s author may edit it, with a role that may comment. A synced comment’s copies on GitHub and GitLab get the new text.',
      requestParams: { path: CommentIdParam },
      requestBody: body(UpdateCommentBody),
      responses: { ...ok(Comment), ...errors(...WRITE) },
    },
    delete: {
      operationId: 'deleteComment',
      summary: 'Delete a comment',
      description:
        'Your own comment, with a role that may comment, or anyone’s as a maintainer or owner. Its synced copies on GitHub and GitLab are deleted too. It can’t be undone.',
      requestParams: { path: CommentIdParam },
      responses: { '204': { description: 'Deleted' }, ...errors(...READ, '422') },
    },
  },
} satisfies ZodOpenApiPathsObject;

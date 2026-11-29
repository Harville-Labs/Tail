import { parseInput } from '@tail/server';
import { CommentIdParam, UpdateCommentBody } from './comment-schemas.ts';
import { readJson } from './http.ts';
import { authenticate, type Handler, param } from './resources.ts';

const BODY_LIMIT = 256 * 1024;

export const updateComment: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const { id } = parseInput(CommentIdParam, { id: param(req, 'id') });
  const body = parseInput(UpdateCommentBody, await readJson(req.request, BODY_LIMIT));
  return Response.json(await services.comments.update(actor, id, body));
};

export const deleteComment: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const { id } = parseInput(CommentIdParam, { id: param(req, 'id') });
  await services.comments.remove(actor, id);
  return new Response(null, { status: 204 });
};

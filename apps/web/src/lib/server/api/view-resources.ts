import { parseInput } from '@tail/server';
import { readJson } from './http.ts';
import { authenticate, type Handler, param, project } from './resources.ts';
import { queryObject } from './schemas.ts';
import {
  BulkActionIdParam,
  BulkUpdateBody,
  CreateMyViewBody,
  CreateProjectViewBody,
  ProjectViewsQuery,
  UpdateViewBody,
  ViewIdParam,
} from './view-schemas.ts';

const BODY_LIMIT = 256 * 1024;

export const listProjectViews: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  const { page } = parseInput(ProjectViewsQuery, queryObject(req.url));
  return Response.json({ views: await deps.services.views.list(actor, { projectId: p.id, page }) });
};

export const createProjectView: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  const body = parseInput(CreateProjectViewBody, await readJson(req.request, BODY_LIMIT));
  return Response.json(await deps.services.views.create(actor, p.id, body), { status: 201 });
};

export const listMyViews: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  return Response.json({
    views: await services.views.list(actor, { projectId: null, page: 'my-issues' }),
  });
};

export const createMyView: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const body = parseInput(CreateMyViewBody, await readJson(req.request, BODY_LIMIT));
  const view = await services.views.create(actor, null, { ...body, page: 'my-issues' });
  return Response.json(view, { status: 201 });
};

export const getView: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const { id } = parseInput(ViewIdParam, { id: param(req, 'id') });
  return Response.json(await services.views.get(actor, id));
};

export const updateView: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const { id } = parseInput(ViewIdParam, { id: param(req, 'id') });
  const body = parseInput(UpdateViewBody, await readJson(req.request, BODY_LIMIT));
  return Response.json(await services.views.update(actor, id, body));
};

export const deleteView: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const { id } = parseInput(ViewIdParam, { id: param(req, 'id') });
  await services.views.remove(actor, id);
  return new Response(null, { status: 204 });
};

export const bulkUpdateIssues: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  const body = parseInput(BulkUpdateBody, await readJson(req.request, BODY_LIMIT));
  return Response.json(await deps.services.bulk.update(actor, p.id, body));
};

export const undoBulkAction: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const { id } = parseInput(BulkActionIdParam, { id: param(req, 'id') });
  return Response.json(await services.bulk.undo(actor, id));
};

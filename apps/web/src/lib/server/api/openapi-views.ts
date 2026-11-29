import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { body, errors, ok, READ, WRITE } from './openapi-helpers.ts';
import { KeyParam } from './schemas.ts';
import {
  BulkActionIdParam,
  BulkResult,
  BulkUpdateBody,
  CreateMyViewBody,
  CreateProjectViewBody,
  ProjectViewsQuery,
  SavedView,
  SavedViewList,
  UpdateViewBody,
  ViewIdParam,
} from './view-schemas.ts';

/** Saved views and bulk edit. */
export const viewPaths = {
  '/api/v1/projects/{key}/views': {
    get: {
      operationId: 'listProjectViews',
      summary: 'List the saved views you see on a project’s list or board',
      description: 'Your personal views and the project’s shared ones, in order.',
      requestParams: { path: KeyParam, query: ProjectViewsQuery },
      responses: { ...ok(SavedViewList), ...errors(...READ, '422') },
    },
    post: {
      operationId: 'createProjectView',
      summary: 'Save a view',
      description:
        'A personal view needs read access; a shared one needs a role with `view.manage_shared` (owner, maintainer, member).',
      requestParams: { path: KeyParam },
      requestBody: body(CreateProjectViewBody),
      responses: { ...ok(SavedView, 'Created', '201'), ...errors(...WRITE) },
    },
  },
  '/api/v1/me/views': {
    get: {
      operationId: 'listMyIssuesViews',
      summary: 'List your saved My issues views',
      responses: { ...ok(SavedViewList), ...errors('401') },
    },
    post: {
      operationId: 'createMyIssuesView',
      summary: 'Save a My issues view',
      requestBody: body(CreateMyViewBody),
      responses: { ...ok(SavedView, 'Created', '201'), ...errors(...WRITE) },
    },
  },
  '/api/v1/views/{id}': {
    get: {
      operationId: 'getView',
      summary: 'Get a saved view',
      requestParams: { path: ViewIdParam },
      responses: { ...ok(SavedView), ...errors(...READ, '422') },
    },
    patch: {
      operationId: 'updateView',
      summary: 'Rename a view, replace its filters, or share or unshare it',
      requestParams: { path: ViewIdParam },
      requestBody: body(UpdateViewBody),
      responses: { ...ok(SavedView), ...errors(...WRITE) },
    },
    delete: {
      operationId: 'deleteView',
      summary: 'Delete a saved view',
      requestParams: { path: ViewIdParam },
      responses: { '204': { description: 'Deleted' }, ...errors(...READ, '422') },
    },
  },
  '/api/v1/projects/{key}/issues/bulk': {
    post: {
      operationId: 'bulkUpdateIssues',
      summary: 'Change the same fields on many issues at once',
      description:
        'One transaction. Each issue gets the same permission checks as a single edit; issues you may not change are skipped and reported in `results`. Inbox and email recipients get one summary for the whole action.',
      requestParams: { path: KeyParam },
      requestBody: body(BulkUpdateBody),
      responses: { ...ok(BulkResult), ...errors(...WRITE) },
    },
  },
  '/api/v1/bulk-actions/{id}/undo': {
    post: {
      operationId: 'undoBulkAction',
      summary: 'Undo a bulk edit you made in the last minute',
      description:
        'Reverts exactly the fields it changed on exactly the issues it changed. A field someone changed since is left alone. Works once.',
      requestParams: { path: BulkActionIdParam },
      responses: { ...ok(BulkResult), ...errors(...WRITE) },
    },
  },
} satisfies ZodOpenApiPathsObject;

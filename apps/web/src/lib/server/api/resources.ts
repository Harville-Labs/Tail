import { MilestoneId, type UserActor } from '@tail/domain';
import { parseInput, type Services } from '@tail/server';
import { uploadFrom } from '../attachments.ts';
import { bearerToken } from '../bearer.ts';
import { ApiError, readJson } from './http.ts';
import {
  AddRepositoryBody,
  CreateCommentBody,
  CreateIssueBody,
  CreateMilestoneBody,
  ListIssuesQuery,
  ListMilestonesQuery,
  ListNotificationsQuery,
  ListProjectsQuery,
  MarkNotificationsReadBody,
  MyIssuesQuery,
  queryObject,
  UpdateIssueBody,
  UpdateMilestoneBody,
} from './schemas.ts';

export type ApiRequest = {
  request: Request;
  url: URL;
  params: Record<string, string>;
  clientAddress: string;
};

export type ApiDeps = { services: Services };

export type Handler = (req: ApiRequest, deps: ApiDeps) => Promise<Response>;

const BODY_LIMIT = 256 * 1024;

async function authenticate(request: Request, services: Services): Promise<UserActor> {
  const token = bearerToken(request);
  if (!token) {
    throw new ApiError(
      401,
      'unauthorized',
      'Send a personal API token as `Authorization: Bearer tail_pat_...`. Create one in your Tail account settings.',
      { 'www-authenticate': 'Bearer' },
    );
  }
  const actor = await services.apiTokens.verify(token, 'api');
  if (!actor) {
    throw new ApiError(401, 'unauthorized', 'The API token is unknown, expired, or revoked.', {
      'www-authenticate': 'Bearer error="invalid_token"',
    });
  }
  return actor;
}

function param(req: ApiRequest, name: string): string {
  const value = req.params[name];
  if (value === undefined) throw new Error(`The route has no [${name}] parameter.`);
  return value;
}

async function project(req: ApiRequest, { services }: ApiDeps) {
  const actor = await authenticate(req.request, services);
  return { actor, project: await services.projects.getByKey(actor, param(req, 'key')) };
}

async function issue(req: ApiRequest, { services }: ApiDeps) {
  const actor = await authenticate(req.request, services);
  return { actor, issue: await services.issues.getByKey(actor, param(req, 'key')) };
}

async function milestone(req: ApiRequest, { services }: ApiDeps) {
  const actor = await authenticate(req.request, services);
  const id = MilestoneId.safeParse(param(req, 'id'));
  if (!id.success) throw new ApiError(404, 'not_found', 'Milestone not found.');
  return { actor, milestone: await services.milestones.get(actor, id.data) };
}

function issueLocation(key: string): Record<string, string> {
  return { location: `/api/v1/issues/${key}` };
}

export const listProjects: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const query = parseInput(ListProjectsQuery, queryObject(req.url));
  return Response.json({ projects: await services.projects.list(actor, query) });
};

export const getProject: Handler = async (req, deps) => {
  return Response.json((await project(req, deps)).project);
};

export const listIssues: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  const query = parseInput(ListIssuesQuery, queryObject(req.url));
  const { assignee, ...filters } = query;
  const page = await deps.services.issues.list(actor, p.id, {
    ...filters,
    ...(assignee !== undefined && { assigneeId: assignee }),
  });
  return Response.json(page);
};

export const createIssue: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  const body = parseInput(CreateIssueBody, await readJson(req.request, BODY_LIMIT));
  const created = await deps.services.issues.create(actor, p.id, body);
  return Response.json(created, { status: 201, headers: issueLocation(created.key) });
};

export const getIssue: Handler = async (req, deps) => {
  const { actor, issue: found } = await issue(req, deps);
  const links = await deps.services.externalLinks.listForIssue(actor, found.id);
  return Response.json({ ...found, links });
};

export const updateIssue: Handler = async (req, deps) => {
  const { actor, issue: current } = await issue(req, deps);
  const body = parseInput(UpdateIssueBody, await readJson(req.request, BODY_LIMIT));
  return Response.json(await deps.services.issues.update(actor, current.id, body));
};

export const deleteIssue: Handler = async (req, deps) => {
  const { actor, issue: current } = await issue(req, deps);
  await deps.services.issues.remove(actor, current.id);
  return new Response(null, { status: 204 });
};

export const listIssueRepositories: Handler = async (req, deps) => {
  const { actor, issue: current } = await issue(req, deps);
  const repositories = await deps.services.repositories.listForIssue(actor, current.id);
  return Response.json({ repositories });
};

export const addIssueRepository: Handler = async (req, deps) => {
  const { actor, issue: current } = await issue(req, deps);
  const body = parseInput(AddRepositoryBody, await readJson(req.request, BODY_LIMIT));
  const repositories = await deps.services.repositories.addToIssue(
    actor,
    current.id,
    body.repository,
  );
  return Response.json({ repositories });
};

export const listComments: Handler = async (req, deps) => {
  const { actor, issue: current } = await issue(req, deps);
  return Response.json({ comments: await deps.services.comments.list(actor, current.id) });
};

export const createComment: Handler = async (req, deps) => {
  const { actor, issue: current } = await issue(req, deps);
  const body = parseInput(CreateCommentBody, await readJson(req.request, BODY_LIMIT));
  const created = await deps.services.comments.create(actor, current.id, body);
  return Response.json(created, { status: 201 });
};

export const listLabels: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  return Response.json({ labels: await deps.services.labels.list(actor, p.id) });
};

export const listStatuses: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  return Response.json({ statuses: await deps.services.statuses.list(actor, p.id) });
};

export const listMilestones: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  const query = parseInput(ListMilestonesQuery, queryObject(req.url));
  return Response.json({ milestones: await deps.services.milestones.list(actor, p.id, query) });
};

export const createMilestone: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  const body = parseInput(CreateMilestoneBody, await readJson(req.request, BODY_LIMIT));
  const created = await deps.services.milestones.create(actor, p.id, body);
  return Response.json(created, {
    status: 201,
    headers: { location: `/api/v1/milestones/${created.id}` },
  });
};

export const getMilestone: Handler = async (req, deps) => {
  return Response.json((await milestone(req, deps)).milestone);
};

export const updateMilestone: Handler = async (req, deps) => {
  const { actor, milestone: current } = await milestone(req, deps);
  const body = parseInput(UpdateMilestoneBody, await readJson(req.request, BODY_LIMIT));
  return Response.json(await deps.services.milestones.update(actor, current.id, body));
};

export const deleteMilestone: Handler = async (req, deps) => {
  const { actor, milestone: current } = await milestone(req, deps);
  await deps.services.milestones.remove(actor, current.id);
  return new Response(null, { status: 204 });
};

export const listMembers: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  return Response.json({ members: await deps.services.memberships.list(actor, p.id) });
};

export const uploadAttachment: Handler = async (req, deps) => {
  const { actor, project: p } = await project(req, deps);
  const created = await deps.services.attachments.upload(
    actor,
    p.id,
    uploadFrom(req.request, req.url),
  );
  return Response.json(created, { status: 201 });
};

export const listAttachments: Handler = async (req, deps) => {
  const { actor, issue: current } = await issue(req, deps);
  return Response.json({ attachments: await deps.services.attachments.list(actor, current.id) });
};

export const listNotifications: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const query = parseInput(ListNotificationsQuery, queryObject(req.url));
  const page = await services.inbox.list(actor, query);
  return Response.json({ notifications: page.entries, nextCursor: page.nextCursor });
};

export const markNotificationsRead: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const body = parseInput(MarkNotificationsReadBody, await readJson(req.request, BODY_LIMIT));
  return Response.json({ updated: await services.inbox.markRead(actor, body) });
};

export const listMyIssues: Handler = async (req, { services }) => {
  const actor = await authenticate(req.request, services);
  const query = parseInput(MyIssuesQuery, queryObject(req.url));
  return Response.json(await services.myIssues.list(actor, query));
};

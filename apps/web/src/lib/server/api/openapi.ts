import { z } from 'zod';
import { createDocument, type ZodOpenApiPathsObject } from 'zod-openapi';
import {
  Cycle,
  CycleIdParam,
  CycleList,
  CycleSettings,
  ListCyclesQuery,
  UpdateCycleBody,
  UpdateCycleSettingsBody,
} from './cycle-schemas.ts';
import { INTAKE_KEY_HEADER, IntakeBody, IntakeReceipt } from './intake.ts';
import {
  AddRelationBody,
  IssueDetail,
  RelationParams,
  Relations,
  SetParentBody,
} from './relation-schemas.ts';
import {
  AddRepositoryBody,
  Attachment,
  AttachmentList,
  Comment,
  CommentList,
  CreateCommentBody,
  CreateIssueBody,
  CreateMilestoneBody,
  ErrorBody,
  Issue,
  IssueKeyParam,
  IssuePage,
  IssueRepositoryList,
  KeyParam,
  LabelList,
  ListIssuesQuery,
  ListMilestonesQuery,
  ListNotificationsQuery,
  ListProjectsQuery,
  ListTemplatesQuery,
  MarkedRead,
  MarkNotificationsReadBody,
  MemberList,
  Milestone,
  MilestoneIdParam,
  MilestoneList,
  MyIssuePage,
  MyIssuesQuery,
  NotificationPage,
  Project,
  ProjectList,
  StatusList,
  Template,
  TemplateIdParam,
  TemplateList,
  UpdateIssueBody,
  UpdateMilestoneBody,
  UploadQuery,
} from './schemas.ts';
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

const ERRORS = {
  '400': 'The body is not valid JSON.',
  '401': 'The token is missing, unknown, expired, or revoked.',
  '403': 'Your role or the token’s scopes do not allow this.',
  '404': 'Not found, or you have no access to the project.',
  '409':
    'The issue changed since you read it, the project is archived, or a milestone with that title exists.',
  '413': 'The body is too large, or the file is over ATTACHMENT_MAX_BYTES.',
  '415': 'The body is not application/json.',
  '422': 'The input is invalid; `error.issues` says which fields.',
  '429': 'Too many requests; wait for `Retry-After` seconds.',
} as const;

type ErrorStatus = keyof typeof ERRORS;

function errors(...statuses: ErrorStatus[]) {
  return Object.fromEntries(
    statuses.map((status) => [
      status,
      { description: ERRORS[status], content: { 'application/json': { schema: ErrorBody } } },
    ]),
  );
}

function ok(schema: z.ZodType, description = 'OK', status = '200') {
  return { [status]: { description, content: { 'application/json': { schema } } } };
}

function body(schema: z.ZodType) {
  return { required: true, content: { 'application/json': { schema } } };
}

const READ = ['401', '403', '404'] as const satisfies ErrorStatus[];
const WRITE = [
  '400',
  '401',
  '403',
  '404',
  '409',
  '413',
  '415',
  '422',
] as const satisfies ErrorStatus[];

export const paths = {
  '/api/v1/projects': {
    get: {
      operationId: 'listProjects',
      summary: 'List the projects you can see',
      requestParams: { query: ListProjectsQuery },
      responses: { ...ok(ProjectList), ...errors('401', '422') },
    },
  },
  '/api/v1/projects/{key}': {
    get: {
      operationId: 'getProject',
      summary: 'Get a project by key',
      requestParams: { path: KeyParam },
      responses: { ...ok(Project), ...errors(...READ) },
    },
  },
  '/api/v1/projects/{key}/issues': {
    get: {
      operationId: 'listIssues',
      summary: 'List issues, newest first or by due date',
      requestParams: { path: KeyParam, query: ListIssuesQuery },
      responses: { ...ok(IssuePage), ...errors(...READ, '422') },
    },
    post: {
      operationId: 'createIssue',
      summary: 'Create an issue',
      requestParams: { path: KeyParam },
      requestBody: body(CreateIssueBody),
      responses: { ...ok(Issue, 'Created', '201'), ...errors(...WRITE) },
    },
  },
  '/api/v1/projects/{key}/attachments': {
    post: {
      operationId: 'uploadAttachment',
      summary: 'Upload a file to attach',
      description:
        'Send the raw file as the body. The type is decided from its bytes: PNG, JPEG, GIF, WebP, AVIF, MP4, WebM, MOV, PDF, ZIP, SVG, or UTF-8 .txt, .log, .json, .csv. The upload is attached once an issue body or comment you save links to its `url`; one nothing links to within 24 hours is deleted. Needs a role that may create issues or comment.',
      requestParams: { path: KeyParam, query: UploadQuery },
      requestBody: {
        required: true,
        content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
      },
      responses: {
        ...ok(Attachment, 'Uploaded', '201'),
        ...errors(...WRITE.filter((s) => s !== '415')),
      },
    },
  },
  '/api/v1/projects/{key}/labels': {
    get: {
      operationId: 'listLabels',
      summary: 'List a project’s labels',
      requestParams: { path: KeyParam },
      responses: { ...ok(LabelList), ...errors(...READ) },
    },
  },
  '/api/v1/projects/{key}/statuses': {
    get: {
      operationId: 'listStatuses',
      summary: 'List a project’s statuses',
      requestParams: { path: KeyParam },
      responses: { ...ok(StatusList), ...errors(...READ) },
    },
  },
  '/api/v1/projects/{key}/templates': {
    get: {
      operationId: 'listTemplates',
      summary: 'List a project’s issue templates',
      requestParams: { path: KeyParam, query: ListTemplatesQuery },
      responses: { ...ok(TemplateList), ...errors(...READ, '422') },
    },
  },
  '/api/v1/templates/{id}': {
    get: {
      operationId: 'getTemplate',
      summary: 'Get an issue template by id',
      requestParams: { path: TemplateIdParam },
      responses: { ...ok(Template), ...errors(...READ) },
    },
  },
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
  '/api/v1/projects/{key}/milestones': {
    get: {
      operationId: 'listMilestones',
      summary: 'List a project’s milestones with their progress',
      requestParams: { path: KeyParam, query: ListMilestonesQuery },
      responses: { ...ok(MilestoneList), ...errors(...READ, '422') },
    },
    post: {
      operationId: 'createMilestone',
      summary: 'Create a milestone (maintainers and owners)',
      requestParams: { path: KeyParam },
      requestBody: body(CreateMilestoneBody),
      responses: { ...ok(Milestone, 'Created', '201'), ...errors(...WRITE) },
    },
  },
  '/api/v1/milestones/{id}': {
    get: {
      operationId: 'getMilestone',
      summary: 'Get a milestone by id, with its progress',
      requestParams: { path: MilestoneIdParam },
      responses: { ...ok(Milestone), ...errors(...READ) },
    },
    patch: {
      operationId: 'updateMilestone',
      summary: 'Update, close, or reopen a milestone (maintainers and owners)',
      requestParams: { path: MilestoneIdParam },
      requestBody: body(UpdateMilestoneBody),
      responses: { ...ok(Milestone), ...errors(...WRITE) },
    },
    delete: {
      operationId: 'deleteMilestone',
      summary: 'Delete a milestone; its issues keep going without one (maintainers and owners)',
      requestParams: { path: MilestoneIdParam },
      responses: { '204': { description: 'Deleted' }, ...errors(...READ) },
    },
  },
  '/api/v1/projects/{key}/cycles': {
    get: {
      operationId: 'listCycles',
      summary: 'List a project’s cycles with their progress and, once ended, their stats',
      requestParams: { path: KeyParam, query: ListCyclesQuery },
      responses: { ...ok(CycleList), ...errors(...READ, '422') },
    },
  },
  '/api/v1/cycles/{id}': {
    get: {
      operationId: 'getCycle',
      summary: 'Get a cycle by id, with its progress and stats',
      requestParams: { path: CycleIdParam },
      responses: { ...ok(Cycle), ...errors(...READ) },
    },
    patch: {
      operationId: 'updateCycle',
      summary: 'Name a cycle (maintainers and owners)',
      requestParams: { path: CycleIdParam },
      requestBody: body(UpdateCycleBody),
      responses: { ...ok(Cycle), ...errors(...WRITE) },
    },
  },
  '/api/v1/projects/{key}/cycle-settings': {
    get: {
      operationId: 'getCycleSettings',
      summary: 'Get whether a project runs cycles, and how long they are',
      requestParams: { path: KeyParam },
      responses: { ...ok(CycleSettings), ...errors(...READ) },
    },
    patch: {
      operationId: 'updateCycleSettings',
      summary:
        'Turn cycles on or off, or change their length and start day (maintainers and owners)',
      requestParams: { path: KeyParam },
      requestBody: body(UpdateCycleSettingsBody),
      responses: { ...ok(CycleSettings), ...errors(...WRITE) },
    },
  },
  '/api/v1/projects/{key}/members': {
    get: {
      operationId: 'listMembers',
      summary: 'List a project’s members and their roles',
      requestParams: { path: KeyParam },
      responses: { ...ok(MemberList), ...errors(...READ) },
    },
  },
  '/api/v1/issues/{key}': {
    get: {
      operationId: 'getIssue',
      summary: 'Get an issue by key, with its linked issues and pull requests',
      requestParams: { path: IssueKeyParam },
      responses: { ...ok(IssueDetail), ...errors(...READ) },
    },
    patch: {
      operationId: 'updateIssue',
      summary: 'Update an issue',
      requestParams: { path: IssueKeyParam },
      requestBody: body(UpdateIssueBody),
      responses: { ...ok(Issue), ...errors(...WRITE) },
    },
    delete: {
      operationId: 'deleteIssue',
      summary: 'Delete an issue (owners only)',
      requestParams: { path: IssueKeyParam },
      responses: { '204': { description: 'Deleted' }, ...errors(...READ) },
    },
  },
  '/api/v1/issues/{key}/repositories': {
    get: {
      operationId: 'listIssueRepositories',
      summary: 'List the project’s repositories and whether the issue is in each',
      requestParams: { path: IssueKeyParam },
      responses: { ...ok(IssueRepositoryList), ...errors(...READ) },
    },
    post: {
      operationId: 'addIssueRepository',
      summary: 'Open the issue in another connected repository too',
      description:
        'Sync creates the issue there, and every copy’s description then lists the others. Adding a repository the issue is already in changes nothing. Needs a role that may edit issues.',
      requestParams: { path: IssueKeyParam },
      requestBody: body(AddRepositoryBody),
      responses: { ...ok(IssueRepositoryList), ...errors(...WRITE) },
    },
  },
  '/api/v1/issues/{key}/parent': {
    put: {
      operationId: 'setParent',
      summary: 'Make the issue a sub-issue of another, or a top-level issue',
      description:
        'The parent must be in the same project, and an issue can’t be below itself. Synced to GitHub as a sub-issue; GitLab keeps it in Tail. Needs a role that may edit issues.',
      requestParams: { path: IssueKeyParam },
      requestBody: body(SetParentBody),
      responses: { ...ok(Issue), ...errors(...WRITE) },
    },
  },
  '/api/v1/issues/{key}/relations': {
    post: {
      operationId: 'addRelation',
      summary: 'Relate the issue to another: blocks, blocked by, duplicate of, or duplicated by',
      description:
        'The other issue may be in any project you can read. Marking an issue a duplicate closes it in its project’s first canceled status; removing the relation reopens it in the status it had. Needs a role that may edit this issue, and the duplicate’s.',
      requestParams: { path: IssueKeyParam },
      requestBody: body(AddRelationBody),
      responses: { ...ok(Relations), ...errors(...WRITE) },
    },
  },
  '/api/v1/issues/{key}/relations/{side}/{other}': {
    delete: {
      operationId: 'removeRelation',
      summary: 'Remove a relation between two issues',
      requestParams: { path: RelationParams },
      responses: { '204': { description: 'Removed' }, ...errors(...READ) },
    },
  },
  '/api/v1/issues/{key}/comments': {
    get: {
      operationId: 'listComments',
      summary: 'List an issue’s comments, oldest first',
      requestParams: { path: IssueKeyParam },
      responses: { ...ok(CommentList), ...errors(...READ) },
    },
    post: {
      operationId: 'createComment',
      summary: 'Comment on an issue',
      requestParams: { path: IssueKeyParam },
      requestBody: body(CreateCommentBody),
      responses: { ...ok(Comment, 'Created', '201'), ...errors(...WRITE) },
    },
  },
  '/api/v1/issues/{key}/attachments': {
    get: {
      operationId: 'listAttachments',
      summary: 'List the files attached to an issue and its comments',
      requestParams: { path: IssueKeyParam },
      responses: { ...ok(AttachmentList), ...errors(...READ) },
    },
  },
  '/api/v1/notifications': {
    get: {
      operationId: 'listNotifications',
      summary: 'List your inbox, newest first',
      description:
        'Entries for issue events that concern you: mentions, assignments, and issues you reported, commented on, or watch. Archived entries and entries from projects you have left are not listed.',
      requestParams: { query: ListNotificationsQuery },
      responses: { ...ok(NotificationPage), ...errors('401', '403', '422') },
    },
  },
  '/api/v1/notifications/read': {
    post: {
      operationId: 'markNotificationsRead',
      summary: 'Mark inbox entries read',
      requestBody: body(MarkNotificationsReadBody),
      responses: { ...ok(MarkedRead), ...errors('400', '401', '403', '413', '415', '422') },
    },
  },
  '/api/v1/me/issues': {
    get: {
      operationId: 'listMyIssues',
      summary: 'List issues that concern you across your projects, recently updated first',
      requestParams: { query: MyIssuesQuery },
      responses: { ...ok(MyIssuePage), ...errors('401', '403', '422') },
    },
  },
  '/api/v1/intake': {
    post: {
      operationId: 'submitFeedback',
      summary: 'Submit feedback from a website form',
      description:
        'Public: authenticated by an intake key, not a token. Creates a `feedback` issue in the project’s first triage status. The body is capped at 16 KiB, and submissions are rate-limited per key and per client address.',
      security: [],
      requestParams: {
        header: z.object({
          [INTAKE_KEY_HEADER]: z.string().optional().meta({
            description: 'The public intake key, tail_pk_... (or send it in the `key` field).',
          }),
        }),
      },
      requestBody: body(IntakeBody),
      responses: {
        ...ok(IntakeReceipt, 'Received', '201'),
        ...errors('400', '401', '403', '413', '415', '422', '429'),
      },
    },
  },
  '/api/v1/openapi.json': {
    get: {
      operationId: 'getOpenApi',
      summary: 'This document',
      security: [],
      responses: { '200': { description: 'The OpenAPI 3.1 document' } },
    },
  },
} satisfies ZodOpenApiPathsObject;

export function openApiDocument(origin: string) {
  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'Tail API',
      version: '1',
      description:
        'Issues, bulk edits, saved views, comments, labels, milestones, cycles, templates, members, and your inbox. See docs/api.md.',
    },
    servers: [{ url: origin }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          description: 'A personal API token, tail_pat_...',
        },
      },
    },
    paths,
  });
}

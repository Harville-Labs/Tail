import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { IssuePriority, IssueType } from '@tail/domain';
import { ConflictError, InvalidInputError, type IssueView, type ProjectView } from '@tail/server';
import { z } from 'zod';
import { issueOutput, issuesOutput } from './format.ts';
import { assigneeId, labelIds, projectByKey, type ToolContext } from './lookup.ts';
import {
  ADD,
  assignee,
  canWrite,
  issueKey,
  labelName,
  limit,
  OVERWRITE,
  planning,
  planningInput,
  projectKey,
  READ,
  REMOVE,
  respond,
  statusName,
} from './tool-kit.ts';

const title = z.string().min(1).max(256);
const body = z
  .string()
  .max(65536)
  .describe('Markdown. Mention a member as @email or @NameWithoutSpaces, like @AdaLovelace.');
const labels = z.array(labelName).max(50).describe('Label names that exist in the project.');

const searchInput = {
  project: projectKey.optional().describe('Project key, like TAIL. Omit to search every project.'),
  text: z.string().min(1).max(200).optional().describe('Matches the title or description.'),
  state: z.enum(['open', 'closed']).optional(),
  status: z.array(statusName).optional().describe('Any of these statuses.'),
  priority: z.array(IssuePriority).optional().describe('Any of these priorities.'),
  type: z.array(IssueType).optional().describe('Any of these types.'),
  assignee: assignee.optional(),
  labels: z.array(labelName).max(10).optional().describe('Has all of these labels.'),
  milestone: z.string().min(1).max(255).optional().describe('A milestone title, or "none".'),
  cycle: z
    .union([z.enum(['current', 'none']), z.number().int().positive()])
    .optional()
    .describe('"current", "none", or a cycle number.'),
  due: z
    .enum(['overdue', 'soon', 'set', 'none'])
    .optional()
    .describe('overdue or soon (within three days) match open issues; set or none match any.'),
  hasParent: z.boolean().optional().describe('true: only sub-issues. false: only top-level.'),
  epic: z.boolean().optional().describe('true: only issues with sub-issues.'),
  blocked: z.boolean().optional().describe('true: only issues an open issue blocks.'),
  limit,
  cursor: z.number().int().positive().optional().describe('From a previous page of one project.'),
};
type SearchArgs = z.infer<z.ZodObject<typeof searchInput>>;

async function searchProject(ctx: ToolContext, project: ProjectView, args: SearchArgs) {
  const { milestone, cycle } = args;
  return ctx.services.issues.list(ctx.actor, project.id, {
    q: args.text,
    state: args.state,
    status: args.status,
    priority: args.priority,
    type: args.type,
    labels: args.labels,
    ...(milestone !== undefined && { milestone: milestone === 'none' ? null : milestone }),
    ...(cycle !== undefined && { cycle: cycle === 'none' ? null : cycle }),
    due: args.due,
    hasParent: args.hasParent,
    epic: args.epic,
    blocked: args.blocked,
    limit: args.limit,
    cursor: args.cursor,
    ...(args.assignee !== undefined && {
      assigneeId: await assigneeId(ctx, project, args.assignee),
    }),
  });
}

/** Searches each project; a project where a name doesn't resolve has no matches. */
async function searchEverywhere(ctx: ToolContext, args: SearchArgs): Promise<IssueView[]> {
  const projects = await ctx.services.projects.list(ctx.actor);
  const pages = await Promise.all(
    projects.map((project) =>
      searchProject(ctx, project, { ...args, cursor: undefined }).catch((caught) => {
        if (caught instanceof InvalidInputError) return { issues: [] };
        throw caught;
      }),
    ),
  );
  return pages
    .flatMap((page) => page.issues)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, args.limit);
}

export function registerIssueTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'search_issues',
    {
      title: 'Search issues',
      description:
        'Finds issues, newest first, in one project or every project you belong to. All filters are optional and combine with AND. Returns each issue’s key, title, status, priority, type, assignee, labels, milestone, cycle, due date, estimate, parent, and version.',
      inputSchema: searchInput,
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        if (!args.project) {
          if (args.cursor !== undefined) {
            throw new InvalidInputError('cursor pages one project; pass project with it.');
          }
          return issuesOutput('All projects', await searchEverywhere(ctx, args), null);
        }
        const project = await projectByKey(ctx, args.project);
        const page = await searchProject(ctx, project, args);
        return issuesOutput(project.key, page.issues, page.nextCursor);
      }),
  );

  server.registerTool(
    'get_issue',
    {
      title: 'Get issue',
      description:
        'Reads one issue by key: fields, description, comments, parent, sub-issues and progress, blocks and duplicate relations, the repositories it is open in, linked pull or merge requests, and the version update_issue needs.',
      inputSchema: { key: issueKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        const [comments, links, relations, repositories] = await Promise.all([
          services.comments.list(actor, issue.id),
          services.externalLinks.listForIssue(actor, issue.id),
          services.relations.forIssue(actor, issue.id),
          services.repositories.listForIssue(actor, issue.id),
        ]);
        return issueOutput(issue, comments, links, relations, repositories);
      }),
  );

  if (!canWrite(ctx)) return;

  server.registerTool(
    'create_issue',
    {
      title: 'Create issue',
      description:
        'Creates an issue and returns it with its key. template (a name from list_templates) fills the fields you leave out. Setting status, priority, labels, assignee, or planning fields needs the member role; without them a reporter’s issue lands in triage.',
      inputSchema: {
        project: projectKey,
        title: title.describe('Used as given; add a template’s title prefix yourself.'),
        body: body.optional(),
        type: IssueType.optional(),
        status: statusName.optional(),
        priority: IssuePriority.optional(),
        labels: labels.optional(),
        assignee: assignee.optional(),
        ...planning,
        parent: issueKey.optional().describe('Makes it a sub-issue of this issue, like TAIL-3.'),
        repositories: z
          .array(z.string().min(1).max(300))
          .max(20)
          .optional()
          .describe(
            'Connected repositories to open it in, like "owner/name"; [] keeps it in Tail only. Omit for the project’s defaults.',
          ),
        template: z.string().min(1).max(80).optional().describe('A name from list_templates.'),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const parent = args.parent ? await services.issues.getByKey(actor, args.parent) : null;
        const created = await services.issues.create(actor, project.id, {
          title: args.title,
          body: args.body,
          type: args.type,
          status: args.status,
          priority: args.priority,
          ...planningInput(args),
          ...(args.labels !== undefined && { labelIds: await labelIds(ctx, project, args.labels) }),
          ...(args.assignee !== undefined && {
            assigneeId: await assigneeId(ctx, project, args.assignee),
          }),
          ...(args.repositories !== undefined && { repositories: args.repositories }),
          ...(args.template !== undefined && {
            templateId: (await services.templates.findByName(actor, project.id, args.template)).id,
          }),
        });
        if (parent) await services.relations.setParent(actor, created.id, { parentId: parent.id });
        const issue = parent ? await services.issues.get(actor, created.id) : created;
        const { text, data } = issueOutput(issue);
        return { text: `Created ${issue.key}.\n\n${text}`, data };
      }),
  );

  server.registerTool(
    'update_issue',
    {
      title: 'Update issue',
      description:
        'Changes fields of an issue and returns it. Pass the version from get_issue; if the issue changed since, nothing is saved. labels replaces the whole set. To close, set a status in the completed or canceled category; to close as a duplicate, use add_relation.',
      inputSchema: {
        key: issueKey,
        version: z.number().int().positive().describe('The version get_issue returned.'),
        title: title.optional(),
        body: body.optional(),
        type: IssueType.optional(),
        status: statusName.optional(),
        priority: IssuePriority.optional(),
        labels: labels.optional(),
        assignee: assignee.optional(),
        ...planning,
      },
      annotations: OVERWRITE,
    },
    (args) =>
      respond(async () => {
        const current = await services.issues.getByKey(actor, args.key);
        const project = await services.projects.get(actor, current.projectId);
        try {
          const issue = await services.issues.update(actor, current.id, {
            version: args.version,
            title: args.title,
            body: args.body,
            type: args.type,
            status: args.status,
            priority: args.priority,
            ...planningInput(args),
            ...(args.labels !== undefined && {
              labelIds: await labelIds(ctx, project, args.labels),
            }),
            ...(args.assignee !== undefined && {
              assigneeId: await assigneeId(ctx, project, args.assignee),
            }),
          });
          const { text, data } = issueOutput(issue);
          return { text: `Updated ${issue.key}.\n\n${text}`, data };
        } catch (caught) {
          if (!(caught instanceof ConflictError)) throw caught;
          const latest = await services.issues.get(actor, current.id);
          throw new ConflictError(
            `${latest.key} changed after version ${args.version} and is now at version ${latest.version}, so nothing was updated. Call get_issue to read the current values, then call update_issue again with version ${latest.version}.`,
          );
        }
      }),
  );

  server.registerTool(
    'delete_issue',
    {
      title: 'Delete issue',
      description:
        'Permanently deletes an issue with its comments and attachments, and its synced copies on GitHub and GitLab, which are closed as not planned where the provider refuses. It cannot be undone. Needs the owner role. Prefer closing it with a canceled status.',
      inputSchema: { key: issueKey },
      annotations: REMOVE,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        await services.issues.remove(actor, issue.id);
        return { text: `Deleted ${issue.key}.`, data: { deleted: issue.key } };
      }),
  );
}

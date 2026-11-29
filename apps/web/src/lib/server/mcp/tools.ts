import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DueDate, Estimate, IssuePriority, IssueType, MilestoneState } from '@tail/domain';
import { ConflictError, ServiceError } from '@tail/server';
import { z } from 'zod';
import { registerAttachmentTools } from './attachment-tools.ts';
import {
  commentOutput,
  cyclesOutput,
  issueOutput,
  issuesOutput,
  labelsOutput,
  milestonesOutput,
  projectsOutput,
  statusesOutput,
  type ToolOutput,
  templatesOutput,
} from './format.ts';
import { registerInboxTools } from './inbox-tools.ts';
import { assigneeId, labelIds, projectByKey, type ToolContext } from './lookup.ts';
import { registerRelationTools } from './relation-tools.ts';
import { registerReportTools } from './report-tools.ts';
import { registerViewTools } from './view-tools.ts';

const projectKey = z.string().min(2).max(10).describe('Project key, like TAIL.');
const issueKey = z.string().min(3).max(24).describe('Issue key, like TAIL-12.');
const labelNames = z.array(z.string().min(1).max(50)).max(50);
const statusName = z
  .string()
  .min(1)
  .max(64)
  .describe('A status name from list_statuses, like In progress.');
const assignee = z
  .string()
  .min(1)
  .max(254)
  .describe('"me", "none", or the email of a project member.');
const milestoneTitle = z.string().min(1).max(255);
const planning = {
  milestone: milestoneTitle
    .nullable()
    .optional()
    .describe('A milestone title from list_milestones; null removes it.'),
  due_date: DueDate.nullable().optional().describe('A date like 2026-12-01; null removes it.'),
  estimate: Estimate.nullable().optional().describe('Points, a whole number; null removes it.'),
  cycle: z
    .union([z.string().min(1).max(64), z.number().int().positive()])
    .nullable()
    .optional()
    .describe(
      '"current", a cycle number from list_cycles, or a cycle id; null takes the issue out of its cycle.',
    ),
};

function planningInput(args: {
  milestone?: string | null | undefined;
  due_date?: string | null | undefined;
  estimate?: number | null | undefined;
  cycle?: string | number | null | undefined;
}) {
  return {
    milestone: args.milestone,
    dueDate: args.due_date,
    estimate: args.estimate,
    cycle: args.cycle,
  };
}

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const ADD = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

async function respond(work: () => Promise<ToolOutput>): Promise<CallToolResult> {
  try {
    const { text, data } = await work();
    return { content: [{ type: 'text', text }], structuredContent: data };
  } catch (caught) {
    if (caught instanceof ServiceError) {
      return { isError: true, content: [{ type: 'text', text: caught.message }] };
    }
    throw caught;
  }
}

function registerReadTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description: 'Lists the Tail projects you can see, with their keys and your role in each.',
      annotations: READ,
    },
    () => respond(async () => projectsOutput(await services.projects.list(actor))),
  );

  server.registerTool(
    'search_issues',
    {
      title: 'Search issues',
      description:
        'Finds issues in a project, newest first. Every filter is optional; filters combine with AND.',
      inputSchema: {
        project: projectKey,
        text: z.string().min(1).max(200).optional().describe('Matches the title or description.'),
        status: z.array(statusName).optional().describe('Any of these statuses.'),
        assignee: assignee.optional(),
        labels: z
          .array(z.string().min(1).max(50))
          .max(10)
          .optional()
          .describe('Has all of these labels.'),
        milestone: milestoneTitle
          .optional()
          .describe('A milestone title, or "none" for issues without a milestone.'),
        cycle: z
          .union([z.string().min(1).max(64), z.number().int().positive()])
          .optional()
          .describe('"current", a cycle number, or "none" for issues in no cycle.'),
        due: z
          .enum(['overdue', 'soon', 'set', 'none'])
          .optional()
          .describe(
            'overdue: open and past the due date. soon: open and due within three days. set or none: has a due date or not.',
          ),
        hasParent: z.boolean().optional().describe('true: only sub-issues. false: only top-level.'),
        epic: z.boolean().optional().describe('true: only issues with sub-issues.'),
        blocked: z.boolean().optional().describe('true: only issues an open issue blocks.'),
        limit: z.number().int().min(1).max(100).default(20),
        cursor: z.number().int().positive().optional().describe('From a previous page.'),
      },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const page = await services.issues.list(actor, project.id, {
          q: args.text,
          status: args.status,
          labels: args.labels,
          ...(args.milestone !== undefined && {
            milestone: args.milestone === 'none' ? null : args.milestone,
          }),
          ...(args.cycle !== undefined && { cycle: args.cycle === 'none' ? null : args.cycle }),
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
        return issuesOutput(project.key, page.issues, page.nextCursor);
      }),
  );

  server.registerTool(
    'get_issue',
    {
      title: 'Get issue',
      description:
        'Reads one issue by key, with its description, comments, parent, sub-issues and progress, blocks and duplicate relations, linked GitHub or GitLab issues, linked pull or merge requests with their state, and the version update_issue needs.',
      inputSchema: { key: issueKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        const [comments, links, relations] = await Promise.all([
          services.comments.list(actor, issue.id),
          services.externalLinks.listForIssue(actor, issue.id),
          services.relations.forIssue(actor, issue.id),
        ]);
        return issueOutput(issue, comments, links, relations);
      }),
  );

  server.registerTool(
    'list_labels',
    {
      title: 'List labels',
      description: 'Lists the labels defined in a project.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        return labelsOutput(project.key, await services.labels.list(actor, project.id));
      }),
  );

  server.registerTool(
    'list_milestones',
    {
      title: 'List milestones',
      description:
        'Lists the milestones of a project, open first and then by due date, each with its due date and how many of its issues and estimate points are closed. Use these titles for milestone in search_issues, create_issue, and update_issue.',
      inputSchema: { project: projectKey, state: MilestoneState.optional() },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const milestones = await services.milestones.list(actor, project.id, { state: args.state });
        return milestonesOutput(project.key, milestones);
      }),
  );

  server.registerTool(
    'list_templates',
    {
      title: 'List issue templates',
      description:
        'Lists the issue templates of a project in order, each with its description, title prefix, Markdown body, and the type, priority, labels, and status it sets. Pass a name as template to create_issue.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const [templates, labels, statuses] = await Promise.all([
          services.templates.list(actor, project.id),
          services.labels.list(actor, project.id),
          services.statuses.list(actor, project.id),
        ]);
        return templatesOutput(project.key, templates, labels, statuses);
      }),
  );

  server.registerTool(
    'list_cycles',
    {
      title: 'List cycles',
      description:
        'Lists the cycles of a project, oldest first, with their dates, whether each is past, current, or upcoming, how many of its issues and estimate points are closed, and for ended cycles what was carried over. Use these numbers, or "current", for cycle in search_issues, create_issue, and update_issue.',
      inputSchema: {
        project: projectKey,
        state: z.enum(['past', 'current', 'upcoming']).optional(),
      },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const cycles = await services.cycles.list(actor, project.id, { state: args.state });
        return cyclesOutput(project.key, cycles);
      }),
  );

  server.registerTool(
    'list_statuses',
    {
      title: 'List statuses',
      description:
        'Lists the workflow statuses of a project in board order, each with its category. Use these names for status in search_issues, create_issue, and update_issue.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        return statusesOutput(project.key, await services.statuses.list(actor, project.id));
      }),
  );
}

function registerWriteTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'create_issue',
    {
      title: 'Create issue',
      description:
        'Creates an issue. Setting status, priority, labels, assignee, milestone, due date, estimate, or cycle needs a member role or higher; without them it lands in triage.',
      inputSchema: {
        project: projectKey,
        title: z.string().min(1).max(256),
        body: z.string().max(65536).optional().describe('Markdown description.'),
        type: IssueType.optional(),
        status: statusName.optional(),
        priority: IssuePriority.optional(),
        labels: labelNames.optional().describe('Label names that already exist in the project.'),
        assignee: assignee.optional(),
        ...planning,
        repositories: z
          .array(z.string().min(1).max(300))
          .max(20)
          .optional()
          .describe(
            'Connected repositories to open the issue in, like "owner/name". [] keeps it in Tail only. Omit it to use the project’s default repositories.',
          ),
        template: z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe(
            'A template name from list_templates. Its body, type, priority, labels, and status fill the fields you leave out. The title is used as given, so add the template’s title prefix yourself.',
          ),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const issue = await services.issues.create(actor, project.id, {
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
        const { text, data } = issueOutput(issue);
        return { text: `Created ${issue.key}.\n\n${text}`, data };
      }),
  );

  server.registerTool(
    'update_issue',
    {
      title: 'Update issue',
      description:
        'Changes fields of an issue. Pass the version from get_issue; if the issue changed since, the update is refused so no edit is lost. labels replaces the whole label set.',
      inputSchema: {
        key: issueKey,
        version: z.number().int().positive().describe('The version get_issue returned.'),
        title: z.string().min(1).max(256).optional(),
        body: z.string().max(65536).optional(),
        status: statusName.optional(),
        priority: IssuePriority.optional(),
        labels: labelNames.optional(),
        assignee: assignee.optional(),
        ...planning,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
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
    'add_comment',
    {
      title: 'Add comment',
      description: 'Adds a Markdown comment to an issue.',
      inputSchema: { key: issueKey, body: z.string().min(1).max(65536) },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        return commentOutput(
          issue.key,
          await services.comments.create(actor, issue.id, { body: args.body }),
        );
      }),
  );
}

/** Registers the tools this actor may use. A read-only token sees only the read tools. */
export function registerTools(server: McpServer, ctx: ToolContext): void {
  registerReadTools(server, ctx);
  const change = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
  if (ctx.actor.scopes.includes('write')) {
    registerWriteTools(server, ctx);
    registerRelationTools(server, ctx, respond, { change });
  }
  registerViewTools(
    server,
    ctx,
    respond,
    { read: READ, change },
    ctx.actor.scopes.includes('write'),
  );
  registerAttachmentTools(server, ctx, respond, { read: READ, add: ADD });
  registerInboxTools(server, ctx, respond, { read: READ });
  registerReportTools(server, ctx, respond, { read: READ });
}

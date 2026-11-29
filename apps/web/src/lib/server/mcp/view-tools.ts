import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import {
  type BulkChanges,
  DueDate,
  Estimate,
  IssuePriority,
  IssueType,
  parseFilters,
  SavedViewId,
  toListInput,
} from '@tail/domain';
import type { BulkResult, SavedView } from '@tail/server';
import { z } from 'zod';
import { issuesOutput, type ToolOutput } from './format.ts';
import { assigneeId, projectByKey, type ToolContext } from './lookup.ts';

type Respond = (work: () => Promise<ToolOutput>) => Promise<CallToolResult>;

const projectKey = z.string().min(2).max(10);
const issueKey = z.string().min(3).max(24);

function viewLine(view: SavedView): string {
  const shared = view.shared ? `shared by ${view.owner.name}` : 'personal';
  return `${view.name} (${view.page}, ${shared}) id ${view.id}: ${view.query || 'no filters'}`;
}

function bulkOutput(result: BulkResult): ToolOutput {
  const lines = [result.dryRun ? `Dry run, nothing changed. ${result.message}` : result.message];
  for (const r of result.results) {
    if (r.outcome === 'skipped') lines.push(`${r.key ?? r.issueId}: skipped, ${r.reason}`);
    else if (r.outcome === 'changed')
      lines.push(`${r.key}: ${Object.keys(r.diff ?? {}).join(', ')}`);
  }
  if (result.bulkActionId)
    lines.push(`Undo within a minute with bulk action ${result.bulkActionId}.`);
  return { text: lines.join('\n'), data: result as unknown as Record<string, unknown> };
}

export function registerViewTools(
  server: McpServer,
  ctx: ToolContext,
  respond: Respond,
  annotations: { read: ToolAnnotations; change: ToolAnnotations },
  write: boolean,
): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_views',
    {
      title: 'List saved views',
      description:
        'Lists the saved views you see: your own and the project’s shared ones. Without a project, lists your My issues views.',
      inputSchema: {
        project: projectKey.optional().describe('Project key, like TAIL. Omit for My issues.'),
        page: z.enum(['list', 'board']).default('list').describe('The project page.'),
      },
      annotations: annotations.read,
    },
    (args) =>
      respond(async () => {
        const project = args.project ? await projectByKey(ctx, args.project) : null;
        const views = await services.views.list(
          actor,
          project
            ? { projectId: project.id, page: args.page }
            : { projectId: null, page: 'my-issues' },
        );
        const text = views.length === 0 ? 'No saved views.' : views.map(viewLine).join('\n');
        return { text, data: { views } };
      }),
  );

  server.registerTool(
    'apply_view',
    {
      title: 'Apply a saved view',
      description: 'Returns the issues a saved view shows, as the page would list them.',
      inputSchema: {
        view: SavedViewId.describe('A view id from list_views.'),
        limit: z.number().int().min(1).max(100).default(20),
        cursor: z.number().int().positive().optional().describe('From a previous page.'),
      },
      annotations: annotations.read,
    },
    (args) =>
      respond(async () => {
        const view = await services.views.get(actor, args.view);
        const filters = parseFilters(new URLSearchParams(view.query));
        if (!view.projectId) {
          const page = await services.myIssues.list(actor, {
            ...toListInput({
              ...filters,
              status: [],
              assignee: null,
              milestone: null,
              due: null,
              sort: 'number',
            }),
            limit: args.limit,
          });
          return issuesOutput(view.name, page.issues, null);
        }
        const input = toListInput(view.page === 'board' ? { ...filters, state: 'all' } : filters);
        const page = await services.issues.list(actor, view.projectId, {
          ...input,
          limit: args.limit,
          ...(args.cursor !== undefined && { cursor: args.cursor }),
        });
        return issuesOutput(view.name, page.issues, page.nextCursor);
      }),
  );

  if (!write) return;
  server.registerTool(
    'bulk_update_issues',
    {
      title: 'Bulk update issues',
      description:
        'Sets the same fields on many issues in one project at once, named by key or by a filter query like the list page URL (at most 1000). Issues you may not change are skipped and listed. Use dry_run first to see what would change. Undo with the REST API within a minute.',
      inputSchema: {
        project: projectKey.describe('Project key, like TAIL.'),
        keys: z.array(issueKey).min(1).max(1000).optional().describe('Issue keys, like TAIL-12.'),
        query: z
          .string()
          .max(2000)
          .optional()
          .describe('Instead of keys: a filter query, like "priority=high&label=bug".'),
        status: z.string().min(1).max(64).optional().describe('A status name.'),
        priority: IssuePriority.optional(),
        type: IssueType.optional(),
        assignee: z
          .string()
          .min(1)
          .max(254)
          .optional()
          .describe('"me", "none", or a member’s email.'),
        add_labels: z.array(z.string().min(1).max(50)).min(1).max(20).optional(),
        remove_labels: z.array(z.string().min(1).max(50)).min(1).max(20).optional(),
        milestone: z
          .string()
          .min(1)
          .max(255)
          .nullable()
          .optional()
          .describe('A title; null removes it.'),
        due_date: DueDate.nullable().optional(),
        estimate: Estimate.nullable().optional(),
        parent: issueKey.nullable().optional().describe('A parent issue key; null removes it.'),
        cycle: z
          .union([z.literal('current'), z.number().int().positive()])
          .nullable()
          .optional()
          .describe('"current" or a cycle number; null takes the issues out of their cycle.'),
        dry_run: z
          .boolean()
          .default(false)
          .describe('Report what would change without changing it.'),
      },
      annotations: annotations.change,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const ids = args.keys
          ? await Promise.all(
              args.keys.map(async (k) => (await services.issues.getByKey(actor, k)).id),
            )
          : undefined;
        const changes: BulkChanges = {
          status: args.status,
          priority: args.priority,
          type: args.type,
          ...(args.assignee !== undefined && {
            assigneeId: await assigneeId(ctx, project, args.assignee),
          }),
          addLabels: args.add_labels,
          removeLabels: args.remove_labels,
          milestone: args.milestone,
          dueDate: args.due_date,
          estimate: args.estimate,
          cycle: args.cycle,
          ...(args.parent !== undefined && {
            parentId: args.parent ? (await services.issues.getByKey(actor, args.parent)).id : null,
          }),
        };
        const result = await services.bulk.update(actor, project.id, {
          ...(ids ? { ids } : { query: args.query }),
          changes: Object.fromEntries(
            Object.entries(changes).filter(([, v]) => v !== undefined),
          ) as BulkChanges,
          dryRun: args.dry_run,
        });
        return bulkOutput(result);
      }),
  );
}

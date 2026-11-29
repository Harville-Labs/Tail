import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parseFilters, toListInput } from '@tail/domain';
import type { SavedView } from '@tail/server';
import { z } from 'zod';
import { describeQuery, filterQuery, filterText, issueFilter } from './filters.ts';
import { issuesOutput, type ToolOutput } from './format.ts';
import { projectByKey, type ToolContext, viewByRef } from './lookup.ts';
import { ADD, CHANGE, canWrite, limit, projectKey, READ, REMOVE, respond } from './tool-kit.ts';

const viewRef = z
  .string()
  .min(1)
  .max(80)
  .describe('A view name or id from list_views. A name is looked up in project, or My issues.');
const viewProject = projectKey
  .optional()
  .describe('Project key, like TAIL. Omit for your My issues views.');
const viewName = z.string().min(1).max(80);

async function viewOutput(ctx: ToolContext, view: SavedView, verb = ''): Promise<ToolOutput> {
  const filter = await describeQuery(ctx, view.projectId, view.query);
  const shared = view.shared ? `shared by ${view.owner.name}` : 'personal';
  const text = `${verb}${view.name} (${view.page}, ${shared}, id ${view.id}): ${filterText(filter)}`;
  const { id, name, page, owner, canManage } = view;
  return {
    text,
    data: { id, name, page, shared: view.shared, owner: owner.name, canManage, filter },
  };
}

export function registerViewTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;
  const scopeProject = (key: string | undefined) => (key ? projectByKey(ctx, key) : null);

  server.registerTool(
    'list_views',
    {
      title: 'List saved views',
      description:
        'Lists saved views: your own and shared ones for a project’s list and board pages, or your My issues views without a project. Returns each view’s name, page, owner, id, and filters.',
      inputSchema: { project: viewProject },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await scopeProject(args.project);
        const pages = project ? (['list', 'board'] as const) : (['my-issues'] as const);
        const views = (
          await Promise.all(
            pages.map((page) =>
              services.views.list(actor, { projectId: project?.id ?? null, page }),
            ),
          )
        ).flat();
        const outputs = await Promise.all(views.map((view) => viewOutput(ctx, view)));
        return {
          text: outputs.length === 0 ? 'No saved views.' : outputs.map((o) => o.text).join('\n'),
          data: { views: outputs.map((o) => o.data) },
        };
      }),
  );

  server.registerTool(
    'apply_view',
    {
      title: 'Apply a saved view',
      description:
        'Returns the issues a saved view shows, as its page lists them, with the same fields as search_issues.',
      inputSchema: {
        view: viewRef,
        project: viewProject,
        limit,
        cursor: z.number().int().positive().optional().describe('From a previous page.'),
      },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const view = await viewByRef(ctx, args.view, await scopeProject(args.project));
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

  if (!canWrite(ctx)) return;

  server.registerTool(
    'create_view',
    {
      title: 'Save a view',
      description:
        'Saves named filters as a view on a project’s list or board page, or on My issues without a project. shared: true shows it to every project member and needs the member role. Returns the view.',
      inputSchema: {
        name: viewName,
        project: viewProject,
        page: z
          .enum(['list', 'board'])
          .default('list')
          .describe('The project page it belongs to. Ignored without a project.'),
        filter: issueFilter.default({}),
        shared: z.boolean().default(false),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await scopeProject(args.project);
        const view = await services.views.create(actor, project?.id ?? null, {
          name: args.name,
          page: project ? args.page : 'my-issues',
          query: await filterQuery(ctx, project, args.filter),
          shared: args.shared,
        });
        return viewOutput(ctx, view, 'Saved ');
      }),
  );

  server.registerTool(
    'update_view',
    {
      title: 'Update a saved view',
      description:
        'Renames a saved view, replaces its filters, or shares or unshares it. filter replaces all of the view’s filters. Only the owner, or a member for a shared view, may change it.',
      inputSchema: {
        view: viewRef,
        project: viewProject,
        name: viewName.optional(),
        filter: issueFilter.optional(),
        shared: z.boolean().optional(),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const view = await viewByRef(ctx, args.view, await scopeProject(args.project));
        const project = view.projectId ? await services.projects.get(actor, view.projectId) : null;
        const updated = await services.views.update(actor, view.id, {
          name: args.name,
          shared: args.shared,
          ...(args.filter && { query: await filterQuery(ctx, project, args.filter) }),
        });
        return viewOutput(ctx, updated, 'Updated ');
      }),
  );

  server.registerTool(
    'delete_view',
    {
      title: 'Delete a saved view',
      description: 'Deletes a saved view. Issues are not affected.',
      inputSchema: { view: viewRef, project: viewProject },
      annotations: REMOVE,
    },
    (args) =>
      respond(async () => {
        const view = await viewByRef(ctx, args.view, await scopeProject(args.project));
        await services.views.remove(actor, view.id);
        return { text: `Deleted the view ${view.name}.`, data: { deleted: view.id } };
      }),
  );
}

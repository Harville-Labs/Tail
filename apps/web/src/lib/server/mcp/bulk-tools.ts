import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BulkActionId, type BulkChanges, IssuePriority, IssueType } from '@tail/domain';
import { type BulkResult, InvalidInputError } from '@tail/server';
import { z } from 'zod';
import { filterQuery, issueFilter } from './filters.ts';
import type { ToolOutput } from './format.ts';
import { assigneeId, projectByKey, type ToolContext } from './lookup.ts';
import {
  assignee,
  CHANGE,
  issueKey,
  labelName,
  OVERWRITE,
  planning,
  planningInput,
  projectKey,
  respond,
  statusName,
} from './tool-kit.ts';

function bulkOutput(result: BulkResult): ToolOutput {
  const lines = [result.dryRun ? `Dry run, nothing changed. ${result.message}` : result.message];
  for (const r of result.results) {
    if (r.outcome === 'skipped') lines.push(`${r.key ?? r.issueId}: skipped, ${r.reason}`);
    else if (r.outcome === 'changed')
      lines.push(`${r.key}: ${Object.keys(r.diff ?? {}).join(', ')}`);
  }
  if (result.bulkActionId)
    lines.push(
      `Undo within a minute with undo_bulk_update and bulk_action ${result.bulkActionId}.`,
    );
  return { text: lines.join('\n'), data: result as unknown as Record<string, unknown> };
}

/** Registers the bulk edit tools; the caller registers them only for a token that may write. */
export function registerBulkTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'bulk_update_issues',
    {
      title: 'Bulk update issues',
      description:
        'Sets the same fields on many issues of one project: those named in keys, or every issue filter matches (at most 1000). Issues you may not change are skipped with the reason. Try dry_run: true first. Returns each change and a bulk_action id for undo_bulk_update.',
      inputSchema: {
        project: projectKey,
        keys: z.array(issueKey).min(1).max(1000).optional().describe('Issue keys, like TAIL-12.'),
        filter: issueFilter.optional().describe('Instead of keys: the issues these filters match.'),
        status: statusName.optional(),
        priority: IssuePriority.optional(),
        type: IssueType.optional(),
        assignee: assignee.optional(),
        add_labels: z.array(labelName).min(1).max(20).optional(),
        remove_labels: z.array(labelName).min(1).max(20).optional(),
        ...planning,
        parent: issueKey.nullable().optional().describe('A parent issue key; null removes it.'),
        dry_run: z
          .boolean()
          .default(false)
          .describe('Report what would change without changing it.'),
      },
      annotations: OVERWRITE,
    },
    (args) =>
      respond(async () => {
        if ((args.keys === undefined) === (args.filter === undefined)) {
          throw new InvalidInputError('Give either keys or filter, not both.');
        }
        const project = await projectByKey(ctx, args.project);
        const target = args.keys
          ? {
              ids: await Promise.all(
                args.keys.map(async (k) => (await services.issues.getByKey(actor, k)).id),
              ),
            }
          : { query: await filterQuery(ctx, project, args.filter ?? {}) };
        const changes: BulkChanges = {
          status: args.status,
          priority: args.priority,
          type: args.type,
          ...(args.assignee !== undefined && {
            assigneeId: await assigneeId(ctx, project, args.assignee),
          }),
          addLabels: args.add_labels,
          removeLabels: args.remove_labels,
          ...planningInput(args),
          ...(args.parent !== undefined && {
            parentId: args.parent ? (await services.issues.getByKey(actor, args.parent)).id : null,
          }),
        };
        const result = await services.bulk.update(actor, project.id, {
          ...target,
          changes: Object.fromEntries(
            Object.entries(changes).filter(([, v]) => v !== undefined),
          ) as BulkChanges,
          dryRun: args.dry_run,
        });
        return bulkOutput(result);
      }),
  );

  server.registerTool(
    'undo_bulk_update',
    {
      title: 'Undo a bulk update',
      description:
        'Reverts a bulk_update_issues change you made in the last minute: exactly the fields it changed, except ones someone changed since. Returns what was reverted.',
      inputSchema: {
        bulk_action: BulkActionId.describe('The bulk_action id bulk_update_issues returned.'),
      },
      annotations: CHANGE,
    },
    (args) => respond(async () => bulkOutput(await services.bulk.undo(actor, args.bulk_action))),
  );
}

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { RelationSide } from '@tail/domain';
import { relationsOutput, type ToolOutput } from './format.ts';
import type { ToolContext } from './lookup.ts';
import { CHANGE, issueKey, respond } from './tool-kit.ts';

const side = RelationSide.describe(
  'How the other issue relates to this one: this issue blocks it, is blocked_by it, is a duplicate_of it, or is duplicated_by it.',
);

/** Registers the relation tools; the caller registers them only for a token that may write. */
export function registerRelationTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  async function output(key: string, verb: string): Promise<ToolOutput> {
    const issue = await services.issues.getByKey(actor, key);
    const { text, data } = relationsOutput(
      issue,
      await services.relations.forIssue(actor, issue.id),
    );
    return { text: `${verb}\n\n${text}`, data };
  }

  server.registerTool(
    'set_parent',
    {
      title: 'Set parent',
      description:
        'Makes an issue a sub-issue of another in the same project, or top-level when parent is null. An issue with sub-issues is an epic. Loops are refused. Returns the issue’s parent, sub-issues, and relations.',
      inputSchema: {
        key: issueKey.describe('The sub-issue, like TAIL-12.'),
        parent: issueKey.nullable().describe('The parent, like TAIL-3, or null.'),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const child = await services.issues.getByKey(actor, args.key);
        const parent = args.parent ? await services.issues.getByKey(actor, args.parent) : null;
        await services.relations.setParent(actor, child.id, { parentId: parent?.id ?? null });
        return output(
          child.key,
          parent
            ? `${child.key} is now a sub-issue of ${parent.key}.`
            : `${child.key} has no parent now.`,
        );
      }),
  );

  server.registerTool(
    'add_relation',
    {
      title: 'Add relation',
      description:
        'Relates two issues in any projects you can read: key blocks, is blocked_by, is a duplicate_of, or is duplicated_by other. duplicate_of closes key as canceled (not planned). Returns key’s relations.',
      inputSchema: {
        key: issueKey.describe('The issue to change, like TAIL-12.'),
        side,
        other: issueKey.describe('The other issue, like OPS-4.'),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        const other = await services.issues.getByKey(actor, args.other);
        await services.relations.add(actor, issue.id, { side: args.side, issueId: other.id });
        return output(issue.key, `Related ${issue.key} to ${other.key}.`);
      }),
  );

  server.registerTool(
    'remove_relation',
    {
      title: 'Remove relation',
      description:
        'Removes a relation add_relation made, named the same way. Removing duplicate_of reopens the duplicate in the status it had, unless someone moved it since. Returns key’s relations.',
      inputSchema: {
        key: issueKey,
        side,
        other: issueKey.describe('The other issue, like OPS-4.'),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        const other = await services.issues.getByKey(actor, args.other);
        await services.relations.remove(actor, issue.id, { side: args.side, issueId: other.id });
        return output(issue.key, `Removed the relation between ${issue.key} and ${other.key}.`);
      }),
  );
}

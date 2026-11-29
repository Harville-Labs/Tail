import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { IssuePriority, IssueType, MyIssueView, NotificationId } from '@tail/domain';
import type { InboxEntryView, IssueView } from '@tail/server';
import { z } from 'zod';
import { issueLine, issueSummary, type ToolOutput } from './format.ts';
import type { ToolContext } from './lookup.ts';

type Respond = (work: () => Promise<ToolOutput>) => Promise<CallToolResult>;

function entryLine(entry: InboxEntryView): string {
  const unread = entry.readAt ? '' : '[unread] ';
  return `${unread}${entry.issue.key} ${entry.issue.title}: ${entry.actor} ${entry.summary} (${entry.reason}, ${entry.createdAt.toISOString()})`;
}

export function notificationsOutput(
  entries: InboxEntryView[],
  nextCursor: string | null,
): ToolOutput {
  const lines = entries.length === 0 ? ['Your inbox is empty.'] : entries.map(entryLine);
  if (nextCursor !== null) lines.push(`More entries. Pass cursor ${nextCursor} for the next page.`);
  return {
    text: lines.join('\n'),
    data: {
      notifications: entries.map((entry) => ({
        id: entry.id,
        issueKey: entry.issue.key,
        issueTitle: entry.issue.title,
        actor: entry.actor,
        summary: entry.summary,
        reason: entry.reason,
        read: entry.readAt !== null,
        createdAt: entry.createdAt.toISOString(),
      })),
      nextCursor,
    },
  };
}

export function myIssuesOutput(issues: IssueView[], nextCursor: string | null): ToolOutput {
  const lines = issues.length === 0 ? ['No issues match.'] : issues.map(issueLine);
  if (nextCursor !== null)
    lines.push(`More issues match. Pass cursor ${nextCursor} for the next page.`);
  return { text: lines.join('\n'), data: { issues: issues.map(issueSummary), nextCursor } };
}

export function registerInboxTools(
  server: McpServer,
  ctx: ToolContext,
  respond: Respond,
  annotations: { read: ToolAnnotations },
): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_notifications',
    {
      title: 'List notifications',
      description:
        'Lists your Tail inbox, newest first: issue events where you were mentioned or assigned, or on issues you reported, commented on, or watch. Reading the list does not mark anything read.',
      inputSchema: {
        unread: z.boolean().optional().describe('Only entries you have not read.'),
        limit: z.number().int().min(1).max(100).default(20),
        cursor: NotificationId.optional().describe('From a previous page.'),
      },
      annotations: annotations.read,
    },
    (args) =>
      respond(async () => {
        const page = await services.inbox.list(actor, args);
        return notificationsOutput(page.entries, page.nextCursor);
      }),
  );

  server.registerTool(
    'my_issues',
    {
      title: 'My issues',
      description:
        'Lists issues that concern you across every project you belong to, recently updated first.',
      inputSchema: {
        view: MyIssueView.default('assigned').describe(
          'assigned, reported, subscribed (watched or mentioned), or recent (any of these, plus issues you commented on).',
        ),
        state: z.enum(['open', 'closed']).optional(),
        priority: z.array(IssuePriority).optional().describe('Any of these priorities.'),
        type: z.array(IssueType).optional().describe('Any of these types.'),
        text: z.string().min(1).max(200).optional().describe('Matches the title or description.'),
        limit: z.number().int().min(1).max(100).default(20),
        cursor: z.string().max(80).optional().describe('From a previous page.'),
      },
      annotations: annotations.read,
    },
    (args) =>
      respond(async () => {
        const { text, ...filters } = args;
        const page = await services.myIssues.list(actor, { ...filters, q: text });
        return myIssuesOutput(page.issues, page.nextCursor);
      }),
  );
}

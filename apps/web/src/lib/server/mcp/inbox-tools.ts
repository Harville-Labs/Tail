import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { IssuePriority, IssueType, MyIssueView, NotificationId } from '@tail/domain';
import { type InboxEntryView, InvalidInputError, type IssueView } from '@tail/server';
import { z } from 'zod';
import { issueLine, issueSummary, type ToolOutput } from './format.ts';
import type { ToolContext } from './lookup.ts';
import { CHANGE, canWrite, issueKey, limit, READ, respond } from './tool-kit.ts';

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

export function registerInboxTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_notifications',
    {
      title: 'List notifications',
      description:
        'Lists your inbox, newest first: changes to issues where you were mentioned or assigned, or that you reported, commented on, or watch. Returns each entry’s id, issue key, who did what, and whether read. Reading marks nothing read.',
      inputSchema: {
        unread: z.boolean().optional().describe('Only entries you have not read.'),
        limit,
        cursor: NotificationId.optional().describe('From a previous page.'),
      },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const page = await services.inbox.list(actor, args);
        return notificationsOutput(page.entries, page.nextCursor);
      }),
  );

  server.registerTool(
    'list_my_issues',
    {
      title: 'My issues',
      description:
        'Lists issues that concern you across every project you belong to, recently updated first, with the same fields as search_issues. view picks which: assigned (the default), reported, subscribed, or recent.',
      inputSchema: {
        view: MyIssueView.default('assigned').describe(
          'assigned, reported, subscribed (watched or mentioned), or recent (any of these, plus issues you commented on).',
        ),
        state: z.enum(['open', 'closed']).optional(),
        priority: z.array(IssuePriority).optional().describe('Any of these priorities.'),
        type: z.array(IssueType).optional().describe('Any of these types.'),
        text: z.string().min(1).max(200).optional().describe('Matches the title or description.'),
        limit,
        cursor: z.string().max(80).optional().describe('From a previous page.'),
      },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const { text, ...filters } = args;
        const page = await services.myIssues.list(actor, { ...filters, q: text });
        return myIssuesOutput(page.issues, page.nextCursor);
      }),
  );

  server.registerTool(
    'get_my_accounts',
    {
      title: 'My linked accounts',
      description:
        'Lists your linked GitHub and GitLab accounts: provider, host, login, and how each was verified. Sync maps assignees through these. Linking happens in the web app.',
      inputSchema: {},
      annotations: READ,
    },
    () =>
      respond(async () => {
        const links = await services.accountLinks.listMine(actor);
        const lines =
          links.length === 0
            ? ['No linked accounts. Link them in Settings → Linked accounts in the web app.']
            : links.map(
                (link) =>
                  `${link.provider} ${new URL(link.webUrl).host} @${link.login} (${link.verifiedVia})`,
              );
        return {
          text: lines.join('\n'),
          data: {
            accounts: links.map((link) => ({
              provider: link.provider,
              baseUrl: link.baseUrl,
              webUrl: link.webUrl,
              login: link.login,
              verifiedVia: link.verifiedVia,
            })),
          },
        };
      }),
  );

  if (!canWrite(ctx)) return;

  server.registerTool(
    'mark_notifications_read',
    {
      title: 'Mark notifications read',
      description:
        'Marks inbox entries read: the ids from list_notifications, every entry on one issue (key), or all. Returns how many changed.',
      inputSchema: {
        ids: z.array(NotificationId).min(1).max(500).optional(),
        key: issueKey.optional().describe('Every entry on this issue.'),
        all: z.literal(true).optional().describe('Every entry in your inbox.'),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const chosen = [args.ids, args.key, args.all].filter((v) => v !== undefined);
        if (chosen.length !== 1) {
          throw new InvalidInputError('Give exactly one of ids, key, or all.');
        }
        const which = args.ids
          ? { ids: args.ids }
          : args.key
            ? { issueId: (await services.issues.getByKey(actor, args.key)).id }
            : { all: true as const };
        const count = await services.inbox.markRead(actor, which);
        return { text: `Marked ${count} read.`, data: { marked: count } };
      }),
  );

  server.registerTool(
    'archive_notifications',
    {
      title: 'Archive notifications',
      description:
        'Removes every inbox entry on one issue from your inbox until something new happens on it. Returns how many were archived.',
      inputSchema: { key: issueKey },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        const count = await services.inbox.archive(actor, issue.id);
        return {
          text: `Archived ${count} ${count === 1 ? 'entry' : 'entries'} on ${issue.key}.`,
          data: { archived: count },
        };
      }),
  );
}

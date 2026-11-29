import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { NotFoundError } from '@tail/server';
import { z } from 'zod';
import { describeEvents } from '../../activity.ts';
import { commentOutput } from './format.ts';
import type { ToolContext } from './lookup.ts';

const commentNumber = z
  .number()
  .int()
  .min(1)
  .describe('The comment’s number in get_issue’s thread, 1 for the oldest.');

import { ADD, CHANGE, canWrite, issueKey, READ, REMOVE, respond } from './tool-kit.ts';

const WATCH = { watch: true, mute: false, default: null } as const;
const WATCH_TEXT = {
  watching: 'You are watching it and hear about every change.',
  muted: 'You muted it and hear about it only when mentioned.',
  participating: 'You hear about it because you reported, were assigned to, or commented on it.',
  not_watching: 'You hear about it only when mentioned or assigned.',
} as const;

/** Comments, the activity timeline, watching, and the repositories an issue is open in. */
export function registerConversationTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_issue_activity',
    {
      title: 'List issue activity',
      description:
        'Lists an issue’s timeline, oldest first: who opened, commented, changed which fields, related, or synced it, and when. Comment bodies are in get_issue.',
      inputSchema: { key: issueKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        const [events, members] = await Promise.all([
          services.events.list(actor, issue.id),
          services.memberships.list(actor, issue.projectId),
        ]);
        const entries = describeEvents(events, {
          users: new Map(members.map((m) => [m.userId, m.name])),
        });
        const lines = entries.map((e) => `${e.at.toISOString()} ${e.actor} ${e.text}`);
        return {
          text: `${issue.key} activity:\n${lines.join('\n') || 'none'}`,
          data: {
            key: issue.key,
            activity: entries.map((e) => ({
              actor: e.actor,
              text: e.text,
              at: e.at.toISOString(),
            })),
          },
        };
      }),
  );

  if (!canWrite(ctx)) return;

  server.registerTool(
    'add_comment',
    {
      title: 'Add comment',
      description:
        'Adds a Markdown comment to an issue. Mention a member as @email or @NameWithoutSpaces to put it in their inbox. Returns the comment.',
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

  /** The issue's comment at `number` in the thread get_issue shows. */
  async function commentAt(key: string, number: number) {
    const issue = await services.issues.getByKey(actor, key);
    const comment = (await services.comments.list(actor, issue.id))[number - 1];
    if (!comment) {
      throw new NotFoundError(
        `${issue.key} has no comment #${number}. get_issue numbers its comments from 1.`,
      );
    }
    return { issue, comment };
  }

  server.registerTool(
    'edit_comment',
    {
      title: 'Edit comment',
      description:
        'Replaces the text of one of your comments, named by issue key and its number in get_issue. Synced copies on GitHub and GitLab get the new text. Returns the comment.',
      inputSchema: { key: issueKey, comment: commentNumber, body: z.string().min(1).max(65536) },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const { issue, comment } = await commentAt(args.key, args.comment);
        const edited = await services.comments.update(actor, comment.id, { body: args.body });
        return commentOutput(issue.key, edited, `Edited comment #${args.comment} on ${issue.key}.`);
      }),
  );

  server.registerTool(
    'delete_comment',
    {
      title: 'Delete comment',
      description:
        'Permanently deletes a comment, named by issue key and its number in get_issue, and its synced copies on GitHub and GitLab. Your own needs a role that may comment; anyone else’s needs maintainer or owner.',
      inputSchema: { key: issueKey, comment: commentNumber },
      annotations: REMOVE,
    },
    (args) =>
      respond(async () => {
        const { issue, comment } = await commentAt(args.key, args.comment);
        await services.comments.remove(actor, comment.id);
        return {
          text: `Deleted comment #${args.comment} on ${issue.key}.`,
          data: { issueKey: issue.key, deleted: args.comment },
        };
      }),
  );

  server.registerTool(
    'watch_issue',
    {
      title: 'Watch or mute an issue',
      description:
        'Sets whether your inbox and email hear about an issue: watch (every change), mute (only mentions), or default (also issues you reported, are assigned, or commented on). Returns your watch state.',
      inputSchema: { key: issueKey, watch: z.enum(['watch', 'mute', 'default']) },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        await services.alertSettings.setIssueWatch(actor, issue.id, WATCH[args.watch]);
        const state = await services.alertSettings.issueWatch(actor, issue.id);
        return { text: `${issue.key}: ${WATCH_TEXT[state]}`, data: { key: issue.key, state } };
      }),
  );

  server.registerTool(
    'open_issue_in_repository',
    {
      title: 'Also open in a repository',
      description:
        'Opens an existing issue in another connected GitHub or GitLab repository of its project too, and keeps them in sync. Returns each repository and whether the issue is linked, pending, or not opened there.',
      inputSchema: {
        key: issueKey,
        repository: z
          .string()
          .min(1)
          .max(300)
          .describe('A connected repository, like "owner/name"; get_project lists them.'),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const issue = await services.issues.getByKey(actor, args.key);
        const repositories = await services.repositories.addToIssue(
          actor,
          issue.id,
          args.repository,
        );
        const lines = repositories.map((r) => `${r.repo}: ${r.state}`);
        return {
          text: `${issue.key} repositories:\n${lines.join('\n')}`,
          data: {
            key: issue.key,
            repositories: repositories.map(({ repo, provider, state, externalUrl }) => ({
              repo,
              provider,
              state,
              externalUrl,
            })),
          },
        };
      }),
  );
}

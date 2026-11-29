import { type IssueId, issuePath, type NotificationEvent, renderNotification } from '@tail/domain';
import { and, eq, sql } from 'drizzle-orm';
import type { SecretBox } from '../crypto.ts';
import type { Database } from '../db/client.ts';
import {
  chatMessages,
  chatWorkspaces,
  issues,
  notificationChannels,
  projects,
} from '../db/schema/index.ts';
import type { JobPayload } from '../jobs/index.ts';
import { issueLinks } from '../services/external-links.ts';
import { loadIssueViews } from '../services/issue-view.ts';
import type { ChatNotifiers, ChatTarget } from './types.ts';

export type NotifyDeps = {
  db: Database;
  secrets: SecretBox;
  notifiers: ChatNotifiers;
  origin: string;
};

/**
 * The `notify.issue` job (ADR 0003). Renders the issue's current state, edits each channel's
 * existing message, and posts a new one only to channels subscribed to `event`. Without an
 * event it only edits.
 */
export function createNotify(deps: NotifyDeps) {
  const { db, secrets, notifiers } = deps;

  async function render(issueId: IssueId) {
    const [view] = await loadIssueViews(db, {
      where: eq(issues.id, issueId),
      showReporterEmail: false,
    });
    if (!view) return null;
    const [project] = await db
      .select({ key: projects.key, name: projects.name })
      .from(projects)
      .where(eq(projects.id, view.projectId));
    if (!project) return null;
    const message = renderNotification({
      issue: view,
      project,
      issueUrl: `${deps.origin}${issuePath({ projectKey: project.key, number: view.number })}`,
      links: await issueLinks(db, issueId),
    });
    return { projectId: view.projectId, message };
  }

  return {
    async issue(payload: JobPayload<'notify.issue'>): Promise<void> {
      const rendered = await render(payload.issueId);
      if (!rendered) return;
      const channels = await db
        .select({ channel: notificationChannels, botToken: chatWorkspaces.botTokenCiphertext })
        .from(notificationChannels)
        .leftJoin(chatWorkspaces, eq(chatWorkspaces.id, notificationChannels.workspaceId))
        .where(eq(notificationChannels.projectId, rendered.projectId));

      const failures: unknown[] = [];
      for (const { channel, botToken } of channels) {
        const notifier = notifiers[channel.provider];
        if (!notifier) continue;
        const target: ChatTarget = {
          channelId: channel.externalChannelId,
          botToken: botToken ? secrets.open(botToken) : null,
          webhookUrl: channel.webhookUrlCiphertext
            ? secrets.open(channel.webhookUrlCiphertext)
            : null,
        };
        try {
          await db.transaction(async (tx) => {
            const lock = `notify:${channel.id}:${payload.issueId}`;
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
            const [existing] = await tx
              .select()
              .from(chatMessages)
              .where(
                and(
                  eq(chatMessages.notificationChannelId, channel.id),
                  eq(chatMessages.issueId, payload.issueId),
                ),
              );
            if (existing) {
              const edited = await notifier.update(
                target,
                existing.externalMessageId,
                rendered.message,
              );
              if (edited === 'updated') return;
            } else if (!payload.event || !channel.events.includes(payload.event)) {
              return;
            }
            const { externalMessageId } = await notifier.post(target, rendered.message);
            await tx
              .insert(chatMessages)
              .values({
                notificationChannelId: channel.id,
                issueId: payload.issueId,
                externalMessageId,
              })
              .onConflictDoUpdate({
                target: [chatMessages.notificationChannelId, chatMessages.issueId],
                set: { externalMessageId, updatedAt: new Date() },
              });
          });
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length > 0) {
        throw new AggregateError(
          failures,
          `Notifying ${failures.length} of ${channels.length} chat channels failed.`,
        );
      }
    },
  };
}

export type Notify = ReturnType<typeof createNotify>;

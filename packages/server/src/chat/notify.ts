import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type IssueId,
  issuePath,
  type NotificationChannelId,
  renderNotification,
} from '@tail/domain';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { SecretBox } from '../crypto.ts';
import type { Database } from '../db/client.ts';
import {
  chatMessageClaims,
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

/** Four times CHAT_CALL_TIMEOUT_MS, so a live claim never lapses mid-call. */
const CLAIM_SECONDS = 120;
const CLAIM_WAIT_MS = 15_000;
const CLAIM_POLL_MS = 100;

export class NotifyBusyError extends Error {
  constructor() {
    super(
      'Another notify.issue run held this channel and issue for 15 seconds; the job will retry.',
    );
  }
}

/**
 * The `notify.issue` job (ADR 0003). Renders the issue's current state, edits each channel's
 * existing message, and posts a new one only to channels subscribed to `event`. Without an
 * event it only edits.
 */
export function createNotify(deps: NotifyDeps) {
  const { db, secrets, notifiers } = deps;

  /**
   * Runs `work` while holding the channel and issue's claim row, waiting for another run's
   * claim to finish. A claim left by a crashed run expires after CLAIM_SECONDS.
   */
  async function withClaim(
    channelId: NotificationChannelId,
    issueId: IssueId,
    work: () => Promise<void>,
  ): Promise<void> {
    const token = randomUUID();
    const deadline = Date.now() + CLAIM_WAIT_MS;
    for (;;) {
      const [claimed] = await db
        .insert(chatMessageClaims)
        .values({
          notificationChannelId: channelId,
          issueId,
          token,
          expiresAt: sql`now() + make_interval(secs => ${CLAIM_SECONDS})`,
        })
        .onConflictDoUpdate({
          target: [chatMessageClaims.notificationChannelId, chatMessageClaims.issueId],
          set: { token, expiresAt: sql`excluded.expires_at` },
          setWhere: lt(chatMessageClaims.expiresAt, sql`now()`),
        })
        .returning({ token: chatMessageClaims.token });
      if (claimed) break;
      if (Date.now() >= deadline) throw new NotifyBusyError();
      await sleep(CLAIM_POLL_MS);
    }
    try {
      await work();
    } finally {
      await db
        .delete(chatMessageClaims)
        .where(
          and(
            eq(chatMessageClaims.notificationChannelId, channelId),
            eq(chatMessageClaims.issueId, issueId),
            eq(chatMessageClaims.token, token),
          ),
        );
    }
  }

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
          await withClaim(channel.id, payload.issueId, async () => {
            const [existing] = await db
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
            await db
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

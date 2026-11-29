import {
  type Actor,
  type ChatProvider,
  ChatWorkspaceId,
  type IssueId,
  type NotificationChannelId,
  NotificationEvent,
  type ProjectId,
} from '@tail/domain';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { DiscordWebhookUrl } from '../chat/discord/webhook-url.ts';
import type { Executor, Transaction } from '../db/client.ts';
import { chatWorkspaces, notificationChannels } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { authorize, type ServiceContext } from './context.ts';
import { InvalidInputError, NotFoundError, parseInput } from './errors.ts';

const Events = z
  .array(NotificationEvent)
  .min(1, 'Choose at least one event.')
  .transform((events) => [...new Set(events)]);

export const AddChannelInput = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('slack'),
    workspaceId: ChatWorkspaceId,
    channelId: z
      .string()
      .trim()
      .regex(
        /^[CG][A-Z0-9]{8,}$/,
        'must be a Slack channel ID like C0123ABCDEF. In Slack, open the channel details; the ID is at the bottom.',
      ),
    events: Events,
  }),
  z.object({
    provider: z.literal('discord'),
    webhookUrl: DiscordWebhookUrl,
    events: Events,
  }),
]);

export type NotificationChannelView = {
  id: NotificationChannelId;
  provider: ChatProvider;
  workspaceName: string | null;
  externalChannelId: string | null;
  events: NotificationEvent[];
  createdAt: Date;
};

/**
 * Queues `notify.issue` in the caller's transaction when the project has any chat channel.
 * Without an event the job only edits messages already posted.
 */
export async function notifyChat(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  projectId: ProjectId,
  issueId: IssueId,
  event?: NotificationEvent,
): Promise<void> {
  if (await hasChannels(tx, projectId)) {
    await jobs.enqueue('notify.issue', { issueId, ...(event && { event }) }, { tx });
  }
}

async function hasChannels(db: Executor, projectId: ProjectId): Promise<boolean> {
  const [row] = await db
    .select({ id: notificationChannels.id })
    .from(notificationChannels)
    .where(eq(notificationChannels.projectId, projectId))
    .limit(1);
  return row !== undefined;
}

export function notificationChannelService(ctx: ServiceContext) {
  const { db } = ctx;

  async function slackDestination(workspaceId: ChatWorkspaceId, channelId: string) {
    const [workspace] = await db
      .select({ provider: chatWorkspaces.provider })
      .from(chatWorkspaces)
      .where(eq(chatWorkspaces.id, workspaceId));
    if (workspace?.provider !== 'slack') {
      throw new InvalidInputError('Connect that Slack workspace before adding its channels.');
    }
    return { workspaceId, externalChannelId: channelId, webhookUrlCiphertext: null };
  }

  return {
    async list(actor: Actor, projectId: ProjectId): Promise<NotificationChannelView[]> {
      await authorize(db, actor, projectId, 'notification.manage');
      return db
        .select({
          id: notificationChannels.id,
          provider: notificationChannels.provider,
          workspaceName: chatWorkspaces.name,
          externalChannelId: notificationChannels.externalChannelId,
          events: notificationChannels.events,
          createdAt: notificationChannels.createdAt,
        })
        .from(notificationChannels)
        .leftJoin(chatWorkspaces, eq(chatWorkspaces.id, notificationChannels.workspaceId))
        .where(eq(notificationChannels.projectId, projectId))
        .orderBy(asc(notificationChannels.createdAt));
    },

    async add(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof AddChannelInput>,
    ): Promise<NotificationChannelId> {
      await authorize(db, actor, projectId, 'notification.manage');
      const data = parseInput(AddChannelInput, input);
      const destination =
        data.provider === 'slack'
          ? await slackDestination(data.workspaceId, data.channelId)
          : {
              workspaceId: null,
              externalChannelId: data.webhookUrl.id,
              webhookUrlCiphertext: ctx.secrets.seal(data.webhookUrl.url),
            };
      const [row] = await db
        .insert(notificationChannels)
        .values({
          projectId,
          provider: data.provider,
          ...destination,
          events: data.events,
          createdBy: actor.kind === 'user' ? actor.userId : null,
        })
        .returning({ id: notificationChannels.id });
      if (!row) throw new Error('Inserting the notification channel returned no row.');
      return row.id;
    },

    async remove(actor: Actor, channelId: NotificationChannelId): Promise<void> {
      const [row] = await db
        .select({ projectId: notificationChannels.projectId })
        .from(notificationChannels)
        .where(eq(notificationChannels.id, channelId));
      if (!row) throw new NotFoundError('Notification channel not found.');
      await authorize(db, actor, row.projectId, 'notification.manage');
      await db.delete(notificationChannels).where(eq(notificationChannels.id, channelId));
    },
  };
}

export type NotificationChannelService = ReturnType<typeof notificationChannelService>;

import type {
  ChatMessageId,
  ChatUserLinkId,
  ChatWorkspaceId,
  IssueId,
  NotificationChannelId,
  NotificationEvent,
  ProjectId,
  UserId,
} from '@tail/domain';
import { index, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id, updatedAt } from './columns.ts';
import { chatProvider } from './enums.ts';
import { issues } from './issues.ts';
import { projects } from './projects.ts';

export const chatWorkspaces = pgTable(
  'chat_workspaces',
  {
    id: id().$type<ChatWorkspaceId>(),
    provider: chatProvider('provider').notNull(),
    externalId: text('external_id').notNull(),
    name: text('name').notNull(),
    botTokenCiphertext: text('bot_token_ciphertext'),
    installedBy: uuid('installed_by')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('chat_workspaces_provider_external_unique').on(t.provider, t.externalId)],
);

export const notificationChannels = pgTable(
  'notification_channels',
  {
    id: id().$type<NotificationChannelId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    provider: chatProvider('provider').notNull(),
    workspaceId: uuid('workspace_id')
      .$type<ChatWorkspaceId>()
      .references(() => chatWorkspaces.id, { onDelete: 'cascade' }),
    externalChannelId: text('external_channel_id'),
    webhookUrlCiphertext: text('webhook_url_ciphertext'),
    events: text('events').array().$type<NotificationEvent[]>().notNull(),
    createdBy: uuid('created_by')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('notification_channels_project_idx').on(t.projectId)],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: id().$type<ChatMessageId>(),
    notificationChannelId: uuid('notification_channel_id')
      .$type<NotificationChannelId>()
      .notNull()
      .references(() => notificationChannels.id, { onDelete: 'cascade' }),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    externalMessageId: text('external_message_id').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('chat_messages_channel_issue_unique').on(t.notificationChannelId, t.issueId)],
);

/**
 * A short lease one `notify.issue` run holds on a channel and issue while it calls the chat
 * provider, so concurrent runs never post twice. No transaction stays open across the call.
 */
export const chatMessageClaims = pgTable(
  'chat_message_claims',
  {
    notificationChannelId: uuid('notification_channel_id')
      .$type<NotificationChannelId>()
      .notNull()
      .references(() => notificationChannels.id, { onDelete: 'cascade' }),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    token: uuid('token').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.notificationChannelId, t.issueId] })],
);

export const chatUserLinks = pgTable(
  'chat_user_links',
  {
    id: id().$type<ChatUserLinkId>(),
    provider: chatProvider('provider').notNull(),
    workspaceId: uuid('workspace_id')
      .$type<ChatWorkspaceId>()
      .notNull()
      .references(() => chatWorkspaces.id, { onDelete: 'cascade' }),
    externalUserId: text('external_user_id').notNull(),
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('chat_user_links_external_unique').on(t.provider, t.workspaceId, t.externalUserId),
  ],
);

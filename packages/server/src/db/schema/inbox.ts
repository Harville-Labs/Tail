import type {
  BulkActionId,
  InboxReason,
  IssueEventId,
  IssueId,
  NotificationId,
  UserId,
} from '@tail/domain';
import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id } from './columns.ts';
import { bulkActions, issueEvents, issues } from './issues.ts';

/** One inbox entry: an issue event one user should see, and why. One per user and event. */
export const notifications = pgTable(
  'notifications',
  {
    id: id().$type<NotificationId>(),
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    issueEventId: uuid('issue_event_id')
      .$type<IssueEventId>()
      .notNull()
      .references(() => issueEvents.id, { onDelete: 'cascade' }),
    reason: text('reason').$type<InboxReason>().notNull(),
    /** Set on the one entry a person gets for a whole bulk action. */
    bulkActionId: uuid('bulk_action_id')
      .$type<BulkActionId>()
      .references(() => bulkActions.id, { onDelete: 'cascade' }),
    readAt: timestamp('read_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('notifications_user_event_unique').on(t.userId, t.issueEventId),
    index('notifications_user_idx').on(t.userId, t.id),
    index('notifications_user_issue_idx').on(t.userId, t.issueId),
    index('notifications_unread_idx')
      .on(t.userId)
      .where(sql`read_at is null and archived_at is null`),
    index('notifications_read_idx').on(t.createdAt).where(sql`read_at is not null`),
  ],
);

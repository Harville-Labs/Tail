import type {
  AlertReason,
  BulkActionId,
  EmailAlertId,
  IssueEventId,
  IssueId,
  ProjectId,
  ProjectInviteId,
  UserId,
} from '@tail/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id, updatedAt } from './columns.ts';
import { alertDelivery, alertLevel, projectRole } from './enums.ts';
import { bulkActions, issueEvents, issues } from './issues.ts';
import { projects } from './projects.ts';

/** A user's email alert settings. No row means the defaults: participating, immediate. */
export const alertPreferences = pgTable('alert_preferences', {
  userId: uuid('user_id')
    .$type<UserId>()
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  level: alertLevel('level').notNull(),
  delivery: alertDelivery('delivery').notNull(),
  digestHour: integer('digest_hour').notNull(),
  timeZone: text('time_zone').notNull(),
  lastDigestOn: date('last_digest_on'),
  updatedAt: updatedAt(),
});

/** Per-project settings: a level that overrides the user's own, and whether they watch it. */
export const projectAlertSettings = pgTable(
  'project_alert_settings',
  {
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    level: alertLevel('level'),
    watching: boolean('watching').notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.projectId] }),
    index('project_alert_settings_project_idx').on(t.projectId),
  ],
);

/** An explicit Watch (true) or Mute (false) on one issue. */
export const issueSubscriptions = pgTable(
  'issue_subscriptions',
  {
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    subscribed: boolean('subscribed').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.issueId] }),
    index('issue_subscriptions_issue_idx').on(t.issueId),
  ],
);

/** One email alert owed to one user about one issue event. Digest alerts wait here until sent. */
export const emailAlerts = pgTable(
  'email_alerts',
  {
    id: id().$type<EmailAlertId>(),
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    issueEventId: uuid('issue_event_id')
      .$type<IssueEventId>()
      .notNull()
      .references(() => issueEvents.id, { onDelete: 'cascade' }),
    reason: text('reason').$type<AlertReason>().notNull(),
    /** Set on the one alert a person gets for a whole bulk action. */
    bulkActionId: uuid('bulk_action_id')
      .$type<BulkActionId>()
      .references(() => bulkActions.id, { onDelete: 'cascade' }),
    digest: boolean('digest').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('email_alerts_user_event_unique').on(t.userId, t.issueEventId),
    index('email_alerts_pending_digest_idx').on(t.userId).where(sql`digest and sent_at is null`),
  ],
);

/** An invitation to a project for an email address with no account yet. */
export const projectInvites = pgTable(
  'project_invites',
  {
    id: id().$type<ProjectInviteId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: projectRole('role').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: uuid('invited_by')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('project_invites_project_email_unique').on(t.projectId, t.email)],
);

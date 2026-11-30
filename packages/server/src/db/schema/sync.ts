import type {
  CommentId,
  ExternalLinkId,
  IntegrationId,
  IssueId,
  LabelId,
  LabelLinkId,
  MilestoneId,
  MilestoneLinkId,
  PollCursor,
  ProjectId,
  SyncAuditId,
  UnsupportedField,
} from '@tail/domain';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.ts';
import {
  externalLinkKind,
  importScope,
  integrationStatus,
  provider,
  pullRequestState,
  syncAuditKind,
} from './enums.ts';
import { githubInstallations } from './github.ts';
import { comments, issues, labels } from './issues.ts';
import { milestones } from './milestones.ts';
import { projects } from './projects.ts';

/** The provider's rate-limit headers from the latest response with this integration's token. */
export type RateLimitSnapshot = {
  limit: number;
  remaining: number;
  resetAt: string;
  observedAt: string;
};

export const integrations = pgTable(
  'integrations',
  {
    id: id().$type<IntegrationId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    provider: provider('provider').notNull(),
    baseUrl: text('base_url').notNull(),
    repo: text('repo').notNull(),
    /** GitLab only: the access token. GitHub authenticates through the app installation. */
    tokenCiphertext: text('token_ciphertext'),
    /** GitLab only: the per-integration webhook secret. GitHub uses the app's. */
    webhookSecretCiphertext: text('webhook_secret_ciphertext'),
    githubInstallationId: bigint('github_installation_id', { mode: 'number' }).references(
      () => githubInstallations.installationId,
      { onDelete: 'set null' },
    ),
    pushNewIssues: boolean('push_new_issues').notNull().default(false),
    status: integrationStatus('status').notNull().default('active'),
    lastError: text('last_error'),
    lastPolledAt: timestamp('last_polled_at', { withTimezone: true }),
    importScope: importScope('import_scope').notNull().default('open'),
    importSince: timestamp('import_since', { withTimezone: true }),
    pollCursor: jsonb('poll_cursor').$type<PollCursor>(),
    lastWebhookAt: timestamp('last_webhook_at', { withTimezone: true }),
    webhookMissedAt: timestamp('webhook_missed_at', { withTimezone: true }),
    webhookProblem: text('webhook_problem'),
    webhookCheckedAt: timestamp('webhook_checked_at', { withTimezone: true }),
    rateLimit: jsonb('rate_limit').$type<RateLimitSnapshot>(),
    /** Optional fields the provider refused or ignored on a write, so sync stops sending them. */
    unsupportedFields: text('unsupported_fields')
      .array()
      .$type<UnsupportedField[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('integrations_project_repo_unique').on(t.projectId, t.provider, t.baseUrl, t.repo),
    check(
      'integrations_auth_check',
      sql`(${t.provider} = 'gitlab' and ${t.tokenCiphertext} is not null and ${t.webhookSecretCiphertext} is not null and ${t.githubInstallationId} is null) or (${t.provider} = 'github' and ${t.tokenCiphertext} is null and ${t.webhookSecretCiphertext} is null)`,
    ),
  ],
);

export const externalLinks = pgTable(
  'external_links',
  {
    id: id().$type<ExternalLinkId>(),
    integrationId: uuid('integration_id')
      .$type<IntegrationId>()
      .notNull()
      .references(() => integrations.id, { onDelete: 'cascade' }),
    kind: externalLinkKind('kind').notNull(),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .references(() => issues.id, { onDelete: 'cascade' }),
    commentId: uuid('comment_id')
      .$type<CommentId>()
      .references(() => comments.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    externalNumber: integer('external_number'),
    externalUrl: text('external_url').notNull(),
    baseSnapshot: jsonb('base_snapshot').$type<unknown>(),
    externalUpdatedAt: timestamp('external_updated_at', { withTimezone: true }),
    title: text('title'),
    pullRequestState: pullRequestState('pull_request_state'),
    closesIssue: boolean('closes_issue'),
    /** Issue links only: provider assignees that are not the Tail assignee, lowercased. */
    unmatchedAssignees: text('unmatched_assignees').array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('external_links_external_unique')
      .on(t.integrationId, t.kind, t.externalId)
      .where(sql`${t.pullRequestState} is null`),
    uniqueIndex('external_links_pull_request_unique')
      .on(t.integrationId, t.externalId, t.issueId)
      .where(sql`${t.pullRequestState} is not null`),
    uniqueIndex('external_links_issue_unique')
      .on(t.integrationId, t.issueId)
      .where(sql`${t.kind} = 'issue'`),
    unique('external_links_comment_unique').on(t.integrationId, t.commentId),
    check(
      'external_links_target_check',
      sql`(${t.kind} = 'issue' and ${t.issueId} is not null and ${t.commentId} is null and ${t.pullRequestState} is null) or (${t.kind} = 'comment' and ${t.commentId} is not null and ${t.issueId} is null and ${t.pullRequestState} is null) or (${t.kind} not in ('issue', 'comment') and ${t.issueId} is not null and ${t.commentId} is null and ${t.pullRequestState} is not null and ${t.title} is not null and ${t.closesIssue} is not null)`,
    ),
  ],
);

/** A Tail milestone's copy in one repository, with the fields both sides last agreed on. */
export const milestoneLinks = pgTable(
  'milestone_links',
  {
    id: id().$type<MilestoneLinkId>(),
    integrationId: uuid('integration_id')
      .$type<IntegrationId>()
      .notNull()
      .references(() => integrations.id, { onDelete: 'cascade' }),
    milestoneId: uuid('milestone_id')
      .$type<MilestoneId>()
      .notNull()
      .references(() => milestones.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    externalUrl: text('external_url').notNull(),
    baseSnapshot: jsonb('base_snapshot').$type<unknown>().notNull(),
    externalUpdatedAt: timestamp('external_updated_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('milestone_links_milestone_unique').on(t.integrationId, t.milestoneId),
    unique('milestone_links_external_unique').on(t.integrationId, t.externalId),
  ],
);

/** A Tail label's copy in one repository, with the fields both sides last agreed on. */
export const labelLinks = pgTable(
  'label_links',
  {
    id: id().$type<LabelLinkId>(),
    integrationId: uuid('integration_id')
      .$type<IntegrationId>()
      .notNull()
      .references(() => integrations.id, { onDelete: 'cascade' }),
    labelId: uuid('label_id')
      .$type<LabelId>()
      .notNull()
      .references(() => labels.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    baseSnapshot: jsonb('base_snapshot').$type<unknown>().notNull(),
    /** The repository uses the label but can't change it, like a GitLab group label. */
    readOnly: boolean('read_only').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('label_links_label_unique').on(t.integrationId, t.labelId),
    unique('label_links_external_unique').on(t.integrationId, t.externalId),
  ],
);

/**
 * A provider comment whose Tail comment was deleted, so sync never imports it again: while its
 * deletion waits, and for good when the provider refuses it.
 */
export const commentTombstones = pgTable(
  'comment_tombstones',
  {
    integrationId: uuid('integration_id')
      .$type<IntegrationId>()
      .notNull()
      .references(() => integrations.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    refused: boolean('refused').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.integrationId, t.externalId] })],
);

/**
 * What sync deleted in Tail, or refused to delete, because of a change on a provider. Rows outlive
 * the issue, label, or milestone they name and the integration that caused them.
 */
export const syncAudit = pgTable(
  'sync_audit',
  {
    id: id().$type<SyncAuditId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    integrationId: uuid('integration_id')
      .$type<IntegrationId>()
      .references(() => integrations.id, { onDelete: 'set null' }),
    kind: syncAuditKind('kind').notNull(),
    subject: text('subject').notNull(),
    externalUrl: text('external_url'),
    createdAt: createdAt(),
  },
  (t) => [index('sync_audit_integration_idx').on(t.integrationId, t.createdAt)],
);

/**
 * The repositories an issue should exist in. A row is the only thing that lets a push create
 * the provider issue; a link to an existing provider issue needs none.
 */
export const issueSyncTargets = pgTable(
  'issue_sync_targets',
  {
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    integrationId: uuid('integration_id')
      .$type<IntegrationId>()
      .notNull()
      .references(() => integrations.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.issueId, t.integrationId] })],
);

/** When opening an issue's page last queued a pull of this link, so page views pull at most every 30 s. */
export const pullOnOpen = pgTable('pull_on_open', {
  externalLinkId: uuid('external_link_id')
    .$type<ExternalLinkId>()
    .primaryKey()
    .references(() => externalLinks.id, { onDelete: 'cascade' }),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
});

import type { CommentId, ExternalLinkId, IntegrationId, IssueId, ProjectId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.ts';
import { externalLinkKind, integrationStatus, provider } from './enums.ts';
import { comments, issues } from './issues.ts';
import { projects } from './projects.ts';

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
    tokenCiphertext: text('token_ciphertext').notNull(),
    webhookSecretCiphertext: text('webhook_secret_ciphertext').notNull(),
    pushNewIssues: boolean('push_new_issues').notNull().default(false),
    status: integrationStatus('status').notNull().default('active'),
    lastError: text('last_error'),
    lastPolledAt: timestamp('last_polled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('integrations_project_repo_unique').on(t.projectId, t.provider, t.baseUrl, t.repo),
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('external_links_external_unique').on(t.integrationId, t.kind, t.externalId),
    unique('external_links_issue_unique').on(t.integrationId, t.issueId),
    unique('external_links_comment_unique').on(t.integrationId, t.commentId),
    check(
      'external_links_target_check',
      sql`(${t.kind} = 'issue' and ${t.issueId} is not null and ${t.commentId} is null) or (${t.kind} = 'comment' and ${t.commentId} is not null and ${t.issueId} is null)`,
    ),
  ],
);

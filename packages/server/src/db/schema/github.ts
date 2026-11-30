import type { ProjectId, UserId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import {
  bigint,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id, updatedAt } from './columns.ts';
import { projects } from './projects.ts';

/** The instance's GitHub App, registered from a manifest. There is at most one. */
export const githubApps = pgTable(
  'github_apps',
  {
    id: id(),
    apiUrl: text('api_url').notNull(),
    webUrl: text('web_url').notNull(),
    appId: integer('app_id').notNull(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    ownerLogin: text('owner_login'),
    htmlUrl: text('html_url').notNull(),
    clientId: text('client_id').notNull(),
    clientSecretCiphertext: text('client_secret_ciphertext').notNull(),
    privateKeyCiphertext: text('private_key_ciphertext').notNull(),
    webhookSecretCiphertext: text('webhook_secret_ciphertext').notNull(),
    /** The `appManifest` version the app was registered from; apps from before versions began are 1. */
    manifestVersion: integer('manifest_version').notNull().default(1),
    /** When the account-link callback URL was known to work: an admin said so, or a link succeeded. */
    callbackConfirmedAt: timestamp('callback_confirmed_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [uniqueIndex('github_apps_one_per_instance').on(sql`(true)`)],
);

/** An account (user or organization) that installed the app, keyed by GitHub's installation id. */
export const githubInstallations = pgTable('github_installations', {
  installationId: bigint('installation_id', { mode: 'number' }).primaryKey(),
  appId: uuid('app_id')
    .notNull()
    .references(() => githubApps.id, { onDelete: 'cascade' }),
  accountLogin: text('account_login').notNull(),
  accountType: text('account_type').notNull(),
  htmlUrl: text('html_url').notNull(),
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** The projects allowed to connect an installation's repositories without another trip to GitHub. */
export const githubInstallationProjects = pgTable(
  'github_installation_projects',
  {
    installationId: bigint('installation_id', { mode: 'number' })
      .notNull()
      .references(() => githubInstallations.installationId, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.installationId, t.projectId] })],
);

/** Instance admins who skipped first-run setup, so `/projects` stops sending them to it. */
export const setupDismissals = pgTable('setup_dismissals', {
  userId: uuid('user_id')
    .$type<UserId>()
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  dismissedAt: timestamp('dismissed_at', { withTimezone: true }).notNull().defaultNow(),
});

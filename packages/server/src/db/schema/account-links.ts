import type { AccountLinkId, UserId } from '@tail/domain';
import { pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id } from './columns.ts';
import { accountVerification, provider } from './enums.ts';

/**
 * A user's verified account on a GitHub or GitLab instance, which sync maps assignees through.
 * `base_url` is the same API root the instance's integrations store. Tail keeps no token.
 */
export const accountLinks = pgTable(
  'account_links',
  {
    id: id().$type<AccountLinkId>(),
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    provider: provider('provider').notNull(),
    baseUrl: text('base_url').notNull(),
    /** Lowercased. */
    login: text('login').notNull(),
    externalUserId: text('external_user_id'),
    verifiedVia: accountVerification('verified_via').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('account_links_login_unique').on(t.provider, t.baseUrl, t.login),
    unique('account_links_user_unique').on(t.userId, t.provider, t.baseUrl),
  ],
);

/**
 * A user's answers to the link-your-accounts step. `dismissed_targets` holds the providers that
 * were relevant when they pressed Skip for now, so a provider relevant only later asks again.
 */
export const accountPrompts = pgTable('account_prompts', {
  userId: uuid('user_id')
    .$type<UserId>()
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  dismissedTargets: text('dismissed_targets').array().notNull().default([]),
  dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  issueHintDismissedAt: timestamp('issue_hint_dismissed_at', { withTimezone: true }),
});

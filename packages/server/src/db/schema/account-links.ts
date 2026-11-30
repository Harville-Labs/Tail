import type { AccountLinkId, UserId } from '@tail/domain';
import { pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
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

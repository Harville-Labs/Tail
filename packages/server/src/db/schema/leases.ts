import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** A job run's hold on a key, like `notify:<channel>:<issue>`, while it calls an outside service. */
export const leases = pgTable('leases', {
  key: text('key').primaryKey(),
  token: uuid('token').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

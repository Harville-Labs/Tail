import { doublePrecision, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** Token buckets shared by every web replica, keyed like `intake:ip:203.0.113.1`. */
export const rateLimitBuckets = pgTable(
  'rate_limit_buckets',
  {
    key: text('key').primaryKey(),
    tokens: doublePrecision('tokens').notNull(),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull(),
    fullAt: timestamp('full_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('rate_limit_buckets_full_at_idx').on(t.fullAt)],
);

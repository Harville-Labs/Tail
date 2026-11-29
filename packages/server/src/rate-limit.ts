import { eq, type SQL, sql } from 'drizzle-orm';
import type { Database } from './db/client.ts';
import { rateLimitBuckets } from './db/schema/index.ts';

export type BucketPolicy = { capacity: number; refillPerSecond: number };

export type RateLimiter = {
  /** Takes one token from `key`'s bucket. Returns 0 when allowed, or the seconds until a token is free. */
  take(key: string, policy: BucketPolicy): Promise<number>;
};

const SWEEP_BATCH = 100;

/**
 * Token buckets in Postgres, so every web replica draws from the same budget. One statement
 * refills and takes atomically; a bucket with no token left is not updated and returns no row.
 */
export function createRateLimiter(db: Database, now: () => number = Date.now): RateLimiter {
  async function take(key: string, policy: BucketPolicy): Promise<number> {
    const at = new Date(now());
    const capacity = sql`${policy.capacity}::float8`;
    const rate = sql`${policy.refillPerSecond}::float8`;
    const taken = sql`${at.toISOString()}::timestamptz`;
    const refilled = sql`least(${capacity}, b.tokens + extract(epoch from (${taken} - b.taken_at)) * ${rate})`;
    const [row] = await db.execute<{ inserted: boolean }>(sql`
      insert into rate_limit_buckets as b (key, tokens, taken_at, full_at)
      values (${key}, ${capacity} - 1, ${taken}, ${taken} + make_interval(secs => 1 / ${rate}))
      on conflict (key) do update set
        tokens = ${refilled} - 1,
        taken_at = excluded.taken_at,
        full_at = excluded.taken_at + make_interval(secs => (${capacity} - ${refilled} + 1) / ${rate})
      where ${refilled} >= 1
      returning (xmax = 0) as inserted
    `);
    if (row) {
      if (row.inserted) await sweep(taken);
      return 0;
    }
    const [bucket] = await db
      .select({ tokens: rateLimitBuckets.tokens, takenAt: rateLimitBuckets.takenAt })
      .from(rateLimitBuckets)
      .where(eq(rateLimitBuckets.key, key));
    if (!bucket) return take(key, policy);
    const tokens = Math.min(
      policy.capacity,
      bucket.tokens + ((at.getTime() - bucket.takenAt.getTime()) / 1000) * policy.refillPerSecond,
    );
    return Math.max(1, Math.ceil((1 - tokens) / policy.refillPerSecond));
  }

  /** A full bucket acts like no bucket, so new keys clear a few of them out. */
  async function sweep(at: SQL): Promise<void> {
    await db.execute(sql`
      delete from rate_limit_buckets where key in (
        select key from rate_limit_buckets where full_at < ${at} limit ${SWEEP_BATCH}
      )
    `);
  }

  return { take };
}

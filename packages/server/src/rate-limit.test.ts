import { describe, expect, test } from 'bun:test';
import { connect } from './db/client.ts';
import { rateLimitBuckets } from './db/schema/index.ts';
import { createRateLimiter } from './rate-limit.ts';
import { testDatabaseUrl, useTestDatabase } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('createRateLimiter', () => {
  const t = useTestDatabase();

  test('allows a burst up to capacity, then says how long to wait', async () => {
    let now = 0;
    const limiter = createRateLimiter(t().db, () => now);
    const policy = { capacity: 2, refillPerSecond: 0.5 };
    const takes = [];
    for (let i = 0; i < 3; i += 1) takes.push(await limiter.take('a', policy));
    expect(takes).toEqual([0, 0, 2]);
    expect(await limiter.take('b', policy)).toBe(0);
    now = 2000;
    expect(await limiter.take('a', policy)).toBe(0);
    expect(await limiter.take('a', policy)).toBe(2);
  });

  test('two instances on separate connections share one budget', async () => {
    if (!testDatabaseUrl) return;
    const other = connect(testDatabaseUrl, { max: 2 });
    try {
      const replicas = [createRateLimiter(t().db, () => 0), createRateLimiter(other.db, () => 0)];
      const policy = { capacity: 4, refillPerSecond: 0.01 };
      const takes = [];
      for (let i = 0; i < 6; i += 1) takes.push(await replicas[i % 2]?.take('ip', policy));
      expect(takes.map((wait) => wait === 0)).toEqual([true, true, true, true, false, false]);
    } finally {
      await other.close();
    }
  });

  test('concurrent takes never hand out more tokens than the bucket holds', async () => {
    const limiter = createRateLimiter(t().db, () => 0);
    const policy = { capacity: 3, refillPerSecond: 0.01 };
    const takes = await Promise.all(Array.from({ length: 10 }, () => limiter.take('k', policy)));
    expect(takes.filter((wait) => wait === 0)).toHaveLength(3);
  });

  test('a new key sweeps buckets that have refilled', async () => {
    let now = 0;
    const limiter = createRateLimiter(t().db, () => now);
    const policy = { capacity: 1, refillPerSecond: 1 };
    for (const key of ['a', 'b', 'c']) await limiter.take(key, policy);
    now = 5000;
    await limiter.take('d', policy);
    const rows = await t().db.select({ key: rateLimitBuckets.key }).from(rateLimitBuckets);
    expect(rows.map((row) => row.key)).toEqual(['d']);
  });
});

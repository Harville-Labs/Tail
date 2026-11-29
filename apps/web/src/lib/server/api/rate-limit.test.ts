import { describe, expect, test } from 'bun:test';
import { TokenBuckets } from './rate-limit.ts';

describe('TokenBuckets', () => {
  test('allows a burst up to capacity, then says how long to wait', () => {
    let now = 0;
    const buckets = new TokenBuckets({ capacity: 2, refillPerSecond: 0.5 }, () => now);
    expect([buckets.take('a'), buckets.take('a'), buckets.take('a')]).toEqual([0, 0, 2]);
    expect(buckets.take('b')).toBe(0);
    now = 2000;
    expect(buckets.take('a')).toBe(0);
    expect(buckets.take('a')).toBe(2);
  });

  test('forgets refilled buckets when it reaches its key limit', () => {
    let now = 0;
    const buckets = new TokenBuckets({ capacity: 1, refillPerSecond: 1 }, () => now, 3);
    for (const key of ['a', 'b', 'c']) buckets.take(key);
    now = 5000;
    buckets.take('d');
    expect(buckets.size).toBe(1);
  });

  test('stays within its key limit even when no bucket has refilled', () => {
    const buckets = new TokenBuckets({ capacity: 1, refillPerSecond: 0.001 }, () => 0, 3);
    for (const key of ['a', 'b', 'c', 'd', 'e']) buckets.take(key);
    expect(buckets.size).toBe(3);
  });
});

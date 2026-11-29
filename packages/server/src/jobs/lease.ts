import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { leases } from '../db/schema/index.ts';

const POLL_MS = 100;

export type LeaseOptions = {
  /** Longer than the slowest outside call `work` makes, so a live lease never lapses. */
  seconds: number;
  /** How long to wait for another run's lease before giving up. */
  waitMs: number;
};

export class LeaseBusyError extends Error {
  constructor(key: string, waitMs: number) {
    super(`Another run held the lease on ${key} for ${waitMs / 1000} seconds; the job will retry.`);
  }
}

/**
 * Runs `work` while holding the lease on `key`, instead of an open transaction, so a slow outside
 * call never pins a database connection. A second run waits for the lease; one left by a crashed
 * run expires after `seconds`.
 */
export async function withLease<T>(
  db: Database,
  key: string,
  options: LeaseOptions,
  work: () => Promise<T>,
): Promise<T> {
  const token = randomUUID();
  const deadline = Date.now() + options.waitMs;
  for (;;) {
    const [taken] = await db
      .insert(leases)
      .values({ key, token, expiresAt: sql`now() + make_interval(secs => ${options.seconds})` })
      .onConflictDoUpdate({
        target: leases.key,
        set: { token, expiresAt: sql`excluded.expires_at` },
        setWhere: lt(leases.expiresAt, sql`now()`),
      })
      .returning({ token: leases.token });
    if (taken) break;
    if (Date.now() >= deadline) throw new LeaseBusyError(key, options.waitMs);
    await sleep(POLL_MS);
  }
  try {
    return await work();
  } finally {
    await db.delete(leases).where(and(eq(leases.key, key), eq(leases.token, token)));
  }
}

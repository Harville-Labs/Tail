import { SYNC_JOBS, syncJobHandlers } from '../jobs/handlers.ts';
import type { TestDb } from '../testing.ts';
import type { Sync } from './index.ts';

/**
 * For sync tests: runs every queued sync job, and the jobs those queue, the way the worker would,
 * and returns how many ran. Other queued jobs are dropped.
 */
export async function drainSyncJobs(env: TestDb, sync: Sync): Promise<number> {
  const handlers = syncJobHandlers(sync) as unknown as Record<
    string,
    (payload: unknown) => Promise<void>
  >;
  let ran = 0;
  for (let round = 0; round < 10; round += 1) {
    const batch: { name: string; data: unknown }[] = [];
    for (const name of SYNC_JOBS) {
      if (name === 'sync.poll') continue;
      for (const job of await env.jobs.boss.findJobs(name)) batch.push({ name, data: job.data });
    }
    await env.jobs.boss.deleteAllJobs();
    if (batch.length === 0) return ran;
    for (const { name, data } of batch) await handlers[name]?.(data);
    ran += batch.length;
  }
  throw new Error('Sync jobs kept queueing more jobs.');
}

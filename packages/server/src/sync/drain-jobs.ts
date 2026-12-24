import { SYNC_JOBS, type SyncJobName, syncJobHandlers } from "../jobs/handlers.ts";
import { JOBS } from "../jobs/index.ts";
import type { TestDb } from "../testing.ts";
import type { Sync } from "./index.ts";

type QueuedJob = { id: string; data: unknown };

/**
 * For sync tests: runs every queued sync job, and the jobs those queue, the way the worker would,
 * and returns how many ran. Other queued jobs are dropped.
 */
export async function drainSyncJobs(env: TestDb, sync: Sync): Promise<number> {
  const handlers = syncJobHandlers(sync);
  const { signal } = new AbortController();
  const run = <N extends SyncJobName>(name: N, { id, data }: QueuedJob) =>
    handlers[name](JOBS[name].parse(data), { id, retryCount: 0, signal });
  let ran = 0;
  for (let round = 0; round < 10; round += 1) {
    const batch: { name: SyncJobName; job: QueuedJob }[] = [];
    for (const name of SYNC_JOBS) {
      if (name === "sync.poll") continue;
      for (const job of await env.jobs.boss.findJobs(name)) batch.push({ name, job });
    }
    await env.jobs.boss.deleteAllJobs();
    if (batch.length === 0) return ran;
    for (const { name, job } of batch) await run(name, job);
    ran += batch.length;
  }
  throw new Error("Sync jobs kept queueing more jobs.");
}

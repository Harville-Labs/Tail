import { type JobHandlers, jobHandlers } from '../../jobs/handlers.ts';
import { JOB_NAMES, type JobName, type Jobs, runJob, startJobs } from '../../jobs/index.ts';
import type { Sync } from '../index.ts';
import { WorkerCrash } from './chaos-provider.ts';
import type { Random } from './rng.ts';

const SYNC_JOBS = JOB_NAMES.filter((name) => name !== 'notify.issue');

/**
 * Jobs whose pg-boss instance the harness can kill and start again. Services hold this object,
 * so they keep enqueueing through whichever instance is current.
 */
export function restartableJobs(databaseUrl: string, first: Jobs) {
  let current = first;
  const jobs: Jobs = {
    get boss() {
      return current.boss;
    },
    enqueue: (name, payload, options) => current.enqueue(name, payload, options),
    work: (name, handler) => current.work(name, handler),
    schedule: (name, cron, payload, options) => current.schedule(name, cron, payload, options),
    unschedule: (name, key, options) => current.unschedule(name, key, options),
    stop: () => current.stop(),
  };
  return {
    jobs,
    /** Kills pg-boss without waiting for anything, then starts a fresh instance. */
    async restart() {
      await current.boss.stop({ graceful: false, close: true });
      current = await startJobs({ databaseUrl, role: 'web', fastRetries: true });
    },
  };
}

export type RestartableJobs = ReturnType<typeof restartableJobs>;

/**
 * Plays the worker: claims queued jobs in a seeded random order and runs them through the real
 * handlers and retry policy. A `WorkerCrash` stops the job where it stands; the worker restarts
 * and the job is failed, as pg-boss does when an active job's worker never comes back.
 */
export function harnessWorker(options: {
  sync: Sync;
  queue: RestartableJobs;
  random: Random;
  log: (line: string) => void;
}) {
  const { queue, random, log } = options;
  const handlers: JobHandlers = jobHandlers({ sync: options.sync, notify: { issue: async () => {} } });

  async function claim(): Promise<{ name: JobName; job: { id: string; data: unknown; retryCount: number } } | null> {
    for (const name of random.shuffle(SYNC_JOBS)) {
      const [job] = await queue.jobs.boss.fetch(name, { batchSize: 1 });
      if (job) return { name, job: { id: job.id, data: job.data, retryCount: job.retryCount ?? 0 } };
    }
    await queue.jobs.boss.deleteQueuedJobs('notify.issue');
    return null;
  }

  async function waiting(): Promise<boolean> {
    for (const name of SYNC_JOBS) {
      const stats = await queue.jobs.boss.getQueue(name);
      if (stats && stats.queuedCount + stats.activeCount > 0) return true;
    }
    return false;
  }

  async function runOne(): Promise<boolean> {
    const claimed = await claim();
    if (!claimed) return false;
    const { name, job } = claimed;
    try {
      await runJob(queue.jobs, name, job, handlers[name] as never);
      await queue.jobs.boss.complete(name, job.id);
    } catch (error) {
      if (error instanceof WorkerCrash) {
        log(`  worker crashed in ${name}: ${error.message}`);
        if (random.chance(0.5)) await queue.restart();
      }
      await queue.jobs.boss.fail(name, job.id, { message: String(error) });
    }
    return true;
  }

  return {
    /** Runs up to `limit` jobs that are due now. */
    async run(limit: number): Promise<number> {
      let ran = 0;
      while (ran < limit && (await runOne())) ran += 1;
      return ran;
    },
    /** Runs jobs until none are queued, waiting out short deferrals, within `deadlineMs`. */
    async drain(deadlineMs = 5000): Promise<void> {
      const deadline = Date.now() + deadlineMs;
      while (Date.now() < deadline) {
        if (await runOne()) continue;
        if (!(await waiting())) return;
        await Bun.sleep(25);
      }
      log('  drain deadline passed with jobs still queued');
    },
  };
}

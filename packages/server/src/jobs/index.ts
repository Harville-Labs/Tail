import { sql } from 'drizzle-orm';
import { fromDrizzle, PgBoss, type SendOptions } from 'pg-boss';
import type { Transaction } from '../db/client.ts';
import { JOB_NAMES, JOBS, type JobName, type JobPayload } from './definitions.ts';

export { JOB_NAMES, JOBS, type JobName, type JobPayload } from './definitions.ts';

export type JobContext = { id: string; retryCount: number; signal: AbortSignal };
export type JobHandler<N extends JobName> = (
  payload: JobPayload<N>,
  context: JobContext,
) => Promise<void>;

export type EnqueueOptions = Omit<SendOptions, 'db'> & { tx?: Transaction };

export type Jobs = {
  boss: PgBoss;
  enqueue<N extends JobName>(
    name: N,
    payload: JobPayload<N>,
    options?: EnqueueOptions,
  ): Promise<string | null>;
  work<N extends JobName>(name: N, handler: JobHandler<N>): Promise<string>;
  schedule<N extends JobName>(
    name: N,
    cron: string,
    payload: JobPayload<N>,
    options: { key: string },
  ): Promise<void>;
  unschedule(name: JobName, key: string, options?: { tx?: Transaction }): Promise<void>;
  stop(): Promise<void>;
};

export type StartJobsOptions = {
  databaseUrl: string;
  role: 'web' | 'worker';
  onError?: (error: Error) => void;
  /** Retries without delay, for the convergence harness. */
  fastRetries?: boolean;
};

/** Parses a claimed job's payload and runs its handler. */
export async function runJob<N extends JobName>(
  _jobs: Pick<Jobs, 'enqueue'>,
  name: N,
  job: { id: string; data: unknown; retryCount: number; signal?: AbortSignal },
  handler: JobHandler<N>,
): Promise<void> {
  const payload = JOBS[name].parse(job.data);
  await handler(payload, {
    id: job.id,
    retryCount: job.retryCount,
    signal: job.signal ?? new AbortController().signal,
  });
}

export async function startJobs(options: StartJobsOptions): Promise<Jobs> {
  const worker = options.role === 'worker';
  const boss = new PgBoss({
    connectionString: options.databaseUrl,
    max: worker ? 10 : 2,
    supervise: worker,
    schedule: worker,
  });
  boss.on('error', options.onError ?? (() => {}));
  await boss.start();
  for (const name of JOB_NAMES) await boss.createQueue(name);

  const jobs: Jobs = {
    boss,
    async enqueue(name, payload, { tx, ...sendOptions } = {}) {
      const data = JOBS[name].parse(payload);
      return boss.send(name, data, tx ? { ...sendOptions, db: fromDrizzle(tx, sql) } : sendOptions);
    },
    async work(name, handler) {
      return boss.work(name, async (batch) => {
        for (const job of batch) await runJob(jobs, name, job, handler);
      });
    },
    async schedule(name, cron, payload, { key }) {
      await boss.schedule(name, cron, JOBS[name].parse(payload), { key });
    },
    async unschedule(name, key, { tx } = {}) {
      await boss.unschedule(name, key, tx ? { db: fromDrizzle(tx, sql) } : {});
    },
    stop: () => boss.stop({ graceful: true }),
  };
  return jobs;
}

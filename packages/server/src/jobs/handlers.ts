import type { Notify } from '../chat/notify.ts';
import { integrations } from '../db/schema/index.ts';
import type { Runtime } from '../runtime.ts';
import { schedulePoll } from '../services/integrations.ts';
import type { Sync } from '../sync/index.ts';
import type { JobHandler, JobName } from './index.ts';

export type JobHandlers = { [N in JobName]: JobHandler<N> };

/** What runs each job. The worker and the convergence harness both dispatch through this. */
export function jobHandlers(deps: { sync: Sync; notify: Pick<Notify, 'issue'> }): JobHandlers {
  const { sync, notify } = deps;
  return {
    'sync.pull-issue': (payload) => sync.pullIssue(payload),
    'sync.push-issue': (payload) => sync.pushIssue(payload),
    'sync.link-pull-request': (payload) => sync.linkPullRequest(payload),
    'sync.poll': (payload) => sync.poll(payload),
    'notify.issue': (payload) => notify.issue(payload),
  };
}

/** Registers every job handler with the queue and schedules each integration's poll. */
export async function registerHandlers(runtime: Runtime): Promise<void> {
  const { db, jobs } = runtime;
  const handlers = jobHandlers(runtime);
  await jobs.work('sync.pull-issue', handlers['sync.pull-issue']);
  await jobs.work('sync.push-issue', handlers['sync.push-issue']);
  await jobs.work('sync.link-pull-request', handlers['sync.link-pull-request']);
  await jobs.work('sync.poll', handlers['sync.poll']);
  await jobs.work('notify.issue', handlers['notify.issue']);
  for (const row of await db.select({ id: integrations.id }).from(integrations)) {
    await schedulePoll(jobs, row.id);
  }
}

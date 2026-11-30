import { webhookHealth } from '@tail/domain';
import { integrations } from '../db/schema/index.ts';
import type { Runtime } from '../runtime.ts';
import { schedulePoll } from '../services/integrations.ts';
import type { Sync } from '../sync/index.ts';
import type { JobHandler, JobName } from './index.ts';

export const SYNC_JOBS = [
  'sync.pull-issue',
  'sync.push-issue',
  'sync.delete-issue',
  'sync.delete-comment',
  'sync.push-milestone',
  'sync.delete-milestone',
  'sync.milestones',
  'sync.push-label',
  'sync.delete-label',
  'sync.labels',
  'sync.link-pull-request',
  'sync.poll',
] as const satisfies readonly JobName[];
export type SyncJobName = (typeof SYNC_JOBS)[number];
export type SyncJobHandlers = { [N in SyncJobName]: JobHandler<N> };

/** What runs each sync job. The worker and the convergence harness both dispatch through this. */
export function syncJobHandlers(sync: Sync): SyncJobHandlers {
  return {
    'sync.pull-issue': (payload) => sync.pullIssue(payload),
    'sync.push-issue': (payload) => sync.pushIssue(payload),
    'sync.delete-issue': (payload) => sync.deleteIssue(payload),
    'sync.delete-comment': (payload) => sync.deleteComment(payload),
    'sync.push-milestone': (payload) => sync.pushMilestone(payload),
    'sync.delete-milestone': (payload) => sync.deleteMilestone(payload),
    'sync.milestones': (payload) => sync.milestones(payload),
    'sync.push-label': (payload) => sync.pushLabel(payload),
    'sync.delete-label': (payload) => sync.deleteLabel(payload),
    'sync.labels': (payload) => sync.labels(payload),
    'sync.link-pull-request': (payload) => sync.linkPullRequest(payload),
    'sync.poll': (payload) => sync.poll(payload),
  };
}

/** Registers every job handler with the queue and schedules each integration's poll. */
export async function registerHandlers(runtime: Runtime): Promise<void> {
  const { db, jobs, notify, email } = runtime;
  const sync = syncJobHandlers(runtime.sync);
  for (const name of SYNC_JOBS) await jobs.work(name, sync[name] as JobHandler<typeof name>);
  await jobs.work('notify.issue', (payload) => notify.issue(payload));
  await jobs.work('attachments.cleanup', async () => {
    await runtime.services.attachments.cleanup();
  });
  await jobs.schedule('attachments.cleanup', '23 * * * *', {}, { key: 'attachments' });
  await jobs.work('issue-event.fan-out', (payload) => runtime.services.inbox.fanOut(payload));
  await jobs.work('bulk-action.fan-out', (payload) => runtime.services.inbox.fanOutBulk(payload));
  await jobs.work('inbox.cleanup', async () => {
    await runtime.services.inbox.cleanup();
  });
  await jobs.schedule('inbox.cleanup', '41 3 * * *', {}, { key: 'inbox' });
  await jobs.work('cycles.tick', () => runtime.services.cycles.tick());
  await jobs.schedule('cycles.tick', '7 0 * * *', {}, { key: 'cycles' });
  if (email) {
    await jobs.work('email.deliver', (payload) => email.deliver(payload));
    await jobs.work('email.digest-tick', () => email.digestTick());
    await jobs.work('email.digest', (payload) => email.digest(payload));
    await jobs.work('email.send', (payload) => email.send(payload));
    await jobs.schedule('email.digest-tick', '*/15 * * * *', {}, { key: 'digest' });
  } else {
    await jobs.unschedule('email.digest-tick', 'digest');
  }
  const rows = await db
    .select({
      id: integrations.id,
      lastWebhookAt: integrations.lastWebhookAt,
      webhookMissedAt: integrations.webhookMissedAt,
      webhookProblem: integrations.webhookProblem,
    })
    .from(integrations);
  for (const row of rows) {
    await schedulePoll(jobs, row.id, webhookHealth(row).state === 'degraded');
  }
}

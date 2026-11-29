import { integrations } from '../db/schema/index.ts';
import type { Runtime } from '../runtime.ts';
import { schedulePoll } from '../services/integrations.ts';

/** Registers every job handler with the queue. Sync and notification handlers are added here. */
export async function registerHandlers(runtime: Runtime): Promise<void> {
  const { db, jobs, sync, notify, email } = runtime;
  await jobs.work('sync.pull-issue', (payload) => sync.pullIssue(payload));
  await jobs.work('sync.push-issue', (payload) => sync.pushIssue(payload));
  await jobs.work('sync.link-pull-request', (payload) => sync.linkPullRequest(payload));
  await jobs.work('sync.poll', (payload) => sync.poll(payload));
  await jobs.work('notify.issue', (payload) => notify.issue(payload));
  await jobs.work('attachments.cleanup', async () => {
    await runtime.services.attachments.cleanup();
  });
  await jobs.schedule('attachments.cleanup', '23 * * * *', {}, { key: 'attachments' });
  if (email) {
    await jobs.work('email.issue-event', (payload) => email.issueEvent(payload));
    await jobs.work('email.deliver', (payload) => email.deliver(payload));
    await jobs.work('email.digest-tick', () => email.digestTick());
    await jobs.work('email.digest', (payload) => email.digest(payload));
    await jobs.work('email.send', (payload) => email.send(payload));
    await jobs.schedule('email.digest-tick', '*/15 * * * *', {}, { key: 'digest' });
  } else {
    await jobs.unschedule('email.digest-tick', 'digest');
  }
  for (const row of await db.select({ id: integrations.id }).from(integrations)) {
    await schedulePoll(jobs, row.id);
  }
}

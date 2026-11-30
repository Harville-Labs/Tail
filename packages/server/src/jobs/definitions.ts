import {
  BulkActionId,
  EmailAlertId,
  IntegrationId,
  IssueEventId,
  IssueId,
  LabelId,
  MilestoneId,
  NotificationEvent,
  UserId,
} from '@tail/domain';
import { z } from 'zod';

export type JobPayloads = {
  'sync.pull-issue': { integrationId: IntegrationId; externalId: string };
  'sync.push-issue': { issueId: IssueId };
  'sync.delete-issue': {
    integrationId: IntegrationId;
    externalId: string;
    externalUrl: string;
    /** The deleted Tail issue's id, which marks the comment left when the provider refuses. */
    issueId: IssueId;
    /** Like `TAIL-12 Fix crash`, for the sync audit. */
    subject: string;
  };
  'sync.delete-comment': {
    integrationId: IntegrationId;
    issueExternalId: string;
    externalId: string;
    externalUrl: string;
    /** Like `Comment on TAIL-12 Fix crash`, for the sync audit when the provider refuses. */
    subject: string;
  };
  'sync.push-milestone': { milestoneId: MilestoneId };
  'sync.delete-milestone': { integrationId: IntegrationId; externalId: string };
  'sync.milestones': { integrationId: IntegrationId };
  'sync.push-label': { labelId: LabelId };
  'sync.delete-label': { integrationId: IntegrationId; externalId: string; name: string };
  'sync.labels': { integrationId: IntegrationId };
  'sync.link-pull-request': { integrationId: IntegrationId; externalId: string };
  'sync.poll': { integrationId: IntegrationId };
  'notify.issue': { issueId: IssueId; event?: NotificationEvent | undefined };
  'attachments.cleanup': Record<string, never>;
  'issue-event.fan-out': { eventId: IssueEventId };
  'bulk-action.fan-out': { bulkActionId: BulkActionId };
  'inbox.cleanup': Record<string, never>;
  'cycles.tick': Record<string, never>;
  'email.deliver': { alertId: EmailAlertId };
  'email.digest-tick': Record<string, never>;
  'email.digest': { userId: UserId; date: string };
  'email.send': { sealed: string };
};

export type JobName = keyof JobPayloads;
export type JobPayload<N extends JobName> = JobPayloads[N];

export const JOBS: { [N in JobName]: z.ZodType<JobPayloads[N]> } = {
  'sync.pull-issue': z.object({ integrationId: IntegrationId, externalId: z.string().min(1) }),
  'sync.push-issue': z.object({ issueId: IssueId }),
  'sync.delete-issue': z.object({
    integrationId: IntegrationId,
    externalId: z.string().min(1),
    externalUrl: z.string().min(1),
    issueId: IssueId,
    subject: z.string().min(1),
  }),
  'sync.delete-comment': z.object({
    integrationId: IntegrationId,
    issueExternalId: z.string().min(1),
    externalId: z.string().min(1),
    externalUrl: z.string().min(1),
    subject: z.string().min(1),
  }),
  'sync.push-milestone': z.object({ milestoneId: MilestoneId }),
  'sync.delete-milestone': z.object({
    integrationId: IntegrationId,
    externalId: z.string().min(1),
  }),
  'sync.milestones': z.object({ integrationId: IntegrationId }),
  'sync.push-label': z.object({ labelId: LabelId }),
  'sync.delete-label': z.object({
    integrationId: IntegrationId,
    externalId: z.string().min(1),
    name: z.string().min(1),
  }),
  'sync.labels': z.object({ integrationId: IntegrationId }),
  'sync.link-pull-request': z.object({
    integrationId: IntegrationId,
    externalId: z.string().min(1),
  }),
  'sync.poll': z.object({ integrationId: IntegrationId }),
  'notify.issue': z.object({ issueId: IssueId, event: NotificationEvent.optional() }),
  'attachments.cleanup': z.strictObject({}),
  'issue-event.fan-out': z.object({ eventId: IssueEventId }),
  'bulk-action.fan-out': z.object({ bulkActionId: BulkActionId }),
  'inbox.cleanup': z.strictObject({}),
  'cycles.tick': z.strictObject({}),
  'email.deliver': z.object({ alertId: EmailAlertId }),
  'email.digest-tick': z.strictObject({}),
  'email.digest': z.object({ userId: UserId, date: z.iso.date() }),
  'email.send': z.object({ sealed: z.string().min(1) }),
};

const MAIL_RETRIES = { retryLimit: 8, retryDelay: 30, retryBackoff: true, retryDelayMax: 3600 };
const SYNC_RETRIES = { retryLimit: 6, retryDelay: 15, retryBackoff: true, retryDelayMax: 600 };

/**
 * Queue options by job. Sending mail backs off from 30 seconds to an hour over 8 retries. A sync
 * job backs off from 15 seconds to 10 minutes over 6 retries; one that runs out is left for
 * `sync.poll`, which finds everything still out of step. A rate limit is not a failure: the job
 * is sent again for when the provider says to retry (`RetryLater`).
 */
export const QUEUE_OPTIONS: Partial<Record<JobName, typeof MAIL_RETRIES>> = {
  'sync.pull-issue': SYNC_RETRIES,
  'sync.push-issue': SYNC_RETRIES,
  'sync.delete-issue': SYNC_RETRIES,
  'sync.delete-comment': SYNC_RETRIES,
  'sync.push-milestone': SYNC_RETRIES,
  'sync.delete-milestone': SYNC_RETRIES,
  'sync.milestones': SYNC_RETRIES,
  'sync.push-label': SYNC_RETRIES,
  'sync.delete-label': SYNC_RETRIES,
  'sync.labels': SYNC_RETRIES,
  'sync.link-pull-request': SYNC_RETRIES,
  'sync.poll': { retryLimit: 2, retryDelay: 30, retryBackoff: true, retryDelayMax: 120 },
  'email.deliver': MAIL_RETRIES,
  'email.digest': MAIL_RETRIES,
  'email.send': MAIL_RETRIES,
  'issue-event.fan-out': { ...MAIL_RETRIES, retryDelay: 5 },
  'bulk-action.fan-out': { ...MAIL_RETRIES, retryDelay: 5 },
};

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(JOBS, name);
}

export const JOB_NAMES: readonly JobName[] = Object.keys(JOBS).filter(isJobName);

import { IntegrationId, IssueId, NotificationEvent } from '@tail/domain';
import { z } from 'zod';

export type JobPayloads = {
  'sync.pull-issue': { integrationId: IntegrationId; externalId: string };
  'sync.push-issue': { issueId: IssueId };
  'sync.link-pull-request': { integrationId: IntegrationId; externalId: string };
  'sync.poll': { integrationId: IntegrationId };
  'notify.issue': { issueId: IssueId; event?: NotificationEvent | undefined };
  'attachments.cleanup': Record<string, never>;
};

export type JobName = keyof JobPayloads;
export type JobPayload<N extends JobName> = JobPayloads[N];

export const JOBS: { [N in JobName]: z.ZodType<JobPayloads[N]> } = {
  'sync.pull-issue': z.object({ integrationId: IntegrationId, externalId: z.string().min(1) }),
  'sync.push-issue': z.object({ issueId: IssueId }),
  'sync.link-pull-request': z.object({
    integrationId: IntegrationId,
    externalId: z.string().min(1),
  }),
  'sync.poll': z.object({ integrationId: IntegrationId }),
  'notify.issue': z.object({ issueId: IssueId, event: NotificationEvent.optional() }),
  'attachments.cleanup': z.strictObject({}),
};

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(JOBS, name);
}

export const JOB_NAMES: readonly JobName[] = Object.keys(JOBS).filter(isJobName);

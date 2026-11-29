import type { Actor, CommentId, IntegrationId, IssueId } from '@tail/domain';
import type { Transaction } from '../db/client.ts';
import { externalLinks } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { ForbiddenError } from './errors.ts';

export type NewExternalLink = {
  integrationId: IntegrationId;
  externalId: string;
  externalNumber: number | null;
  externalUrl: string;
  baseSnapshot: unknown;
  externalUpdatedAt: Date | null;
};

export function assertCanLink(actor: Actor, link: NewExternalLink | undefined): void {
  if (link && (actor.kind !== 'sync' || actor.integrationId !== link.integrationId)) {
    throw new ForbiddenError('Only sync for this integration may link external records.');
  }
}

/** Links an issue to its external copy and tells chat, so a feedback message shows the link. */
export async function linkIssue(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  issueId: IssueId,
  link: NewExternalLink,
): Promise<void> {
  await tx.insert(externalLinks).values({ kind: 'issue', issueId, ...link });
  await jobs.enqueue('notify.issue', { issueId, event: 'issue.synced' }, { tx });
}

export async function linkComment(
  tx: Transaction,
  commentId: CommentId,
  link: NewExternalLink,
): Promise<void> {
  await tx.insert(externalLinks).values({ kind: 'comment', commentId, ...link });
}

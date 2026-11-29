import type { Actor, CommentId, IntegrationId, IssueId, PullRequestState } from '@tail/domain';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Executor, Transaction } from '../db/client.ts';
import { externalLinks } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { ForbiddenError } from './errors.ts';
import { announceChange } from './live.ts';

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
  await announceChange(tx, issueId);
}

export async function linkComment(
  tx: Transaction,
  commentId: CommentId,
  link: NewExternalLink,
): Promise<void> {
  await tx.insert(externalLinks).values({ kind: 'comment', commentId, ...link });
}

/** Whether the issue is synced with a provider issue, so its edits are pushed there. */
export async function isSynced(db: Executor, issueId: IssueId): Promise<boolean> {
  const [row] = await db
    .select({ id: externalLinks.id })
    .from(externalLinks)
    .where(and(eq(externalLinks.issueId, issueId), eq(externalLinks.kind, 'issue')))
    .limit(1);
  return row !== undefined;
}

export type PullRequestLinkFields = {
  integrationId: IntegrationId;
  externalId: string;
  externalNumber: number;
  externalUrl: string;
  title: string;
  pullRequestState: PullRequestState;
  closesIssue: boolean;
  externalUpdatedAt: Date;
};

/** Links a pull request to an issue, or updates the link, and tells chat when anything shows. */
export async function savePullRequestLink(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  issueId: IssueId,
  link: PullRequestLinkFields,
  previous: PullRequestLinkFields | null,
): Promise<void> {
  await tx
    .insert(externalLinks)
    .values({ kind: 'pull_request', issueId, ...link })
    .onConflictDoUpdate({
      target: [externalLinks.integrationId, externalLinks.externalId, externalLinks.issueId],
      targetWhere: sql`${externalLinks.pullRequestState} is not null`,
      set: {
        externalNumber: link.externalNumber,
        externalUrl: link.externalUrl,
        title: link.title,
        pullRequestState: link.pullRequestState,
        closesIssue: link.closesIssue,
        externalUpdatedAt: link.externalUpdatedAt,
        updatedAt: new Date(),
      },
    });
  const shown =
    !previous ||
    previous.pullRequestState !== link.pullRequestState ||
    previous.title !== link.title ||
    previous.externalUrl !== link.externalUrl;
  if (!shown) return;
  await jobs.enqueue('notify.issue', { issueId }, { tx });
  await announceChange(tx, issueId);
}

/** Removes the links of a pull request to issues it no longer refers to. */
export async function unlinkPullRequest(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  integrationId: IntegrationId,
  externalId: string,
  issueIds: readonly IssueId[],
): Promise<void> {
  if (issueIds.length === 0) return;
  await tx
    .delete(externalLinks)
    .where(
      and(
        eq(externalLinks.integrationId, integrationId),
        eq(externalLinks.kind, 'pull_request'),
        eq(externalLinks.externalId, externalId),
        inArray(externalLinks.issueId, [...issueIds]),
      ),
    );
  for (const issueId of issueIds) {
    await jobs.enqueue('notify.issue', { issueId }, { tx });
    await announceChange(tx, issueId);
  }
}

import type { Actor, CommentId, IntegrationId, IssueId, PullRequestState } from '@tail/domain';
import { and, count, eq, inArray, or, type SQL, sql } from 'drizzle-orm';
import type { Executor, Transaction } from '../db/client.ts';
import {
  externalLinks,
  issueEvents,
  issueRelations,
  issueSyncTargets,
  issues,
} from '../db/schema/index.ts';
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
  /** Provider assignees that are not the Tail assignee. */
  unmatchedAssignees?: string[];
};

export function assertCanLink(actor: Actor, link: NewExternalLink | undefined): void {
  if (link && (actor.kind !== 'sync' || actor.integrationId !== link.integrationId)) {
    throw new ForbiddenError('Only sync for this integration may link external records.');
  }
}

/**
 * Whether sync unlinked the issue from the `issue_sync_targets` row's repository after the row
 * was added, which stops pushes from creating the issue there again until someone re-adds it.
 * Correlated to the row of the surrounding query, so use it in a `where`: Drizzle leaves column
 * names unqualified in the select list of a single-table query, which breaks the correlation.
 */
export function unlinkedSinceChosen(): SQL<boolean> {
  return sql<boolean>`exists (select 1 from ${issueEvents} where ${issueEvents.issueId} = ${issueSyncTargets.issueId} and ${issueEvents.kind} = 'sync.unlinked' and ${issueEvents.payload}->>'integrationId' = ${issueSyncTargets.integrationId}::text and ${issueEvents.createdAt} > ${issueSyncTargets.createdAt})`;
}

/** How many provider issues the issue is linked to, one per repository. */
export async function issueLinkCount(db: Executor, issueId: IssueId): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(externalLinks)
    .where(and(eq(externalLinks.issueId, issueId), eq(externalLinks.kind, 'issue')));
  return row?.n ?? 0;
}

/**
 * Synced issues whose synced relations name `issueId`: its sub-issues and the issues it blocks.
 * Their relations sync waits until this one is linked, so linking it, or deleting it, pushes them.
 */
export async function pushIssuesRelatedTo(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  issueId: IssueId,
): Promise<void> {
  const rows = await tx
    .selectDistinct({ issueId: issues.id })
    .from(issues)
    .innerJoin(
      externalLinks,
      and(eq(externalLinks.issueId, issues.id), eq(externalLinks.kind, 'issue')),
    )
    .where(
      or(
        eq(issues.parentId, issueId),
        inArray(
          issues.id,
          tx
            .select({ id: issueRelations.toIssueId })
            .from(issueRelations)
            .where(and(eq(issueRelations.fromIssueId, issueId), eq(issueRelations.kind, 'blocks'))),
        ),
      ),
    );
  for (const row of rows) await jobs.enqueue('sync.push-issue', { issueId: row.issueId }, { tx });
}

/**
 * Links an issue to its external copy and tells chat, so a feedback message shows the link.
 * When the issue now has copies in several repositories, it queues a push so every copy's
 * description lists the others, and it pushes the issues whose relations name it.
 */
export async function linkIssue(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  issueId: IssueId,
  link: NewExternalLink,
): Promise<void> {
  await tx.insert(externalLinks).values({ kind: 'issue', issueId, ...link });
  await jobs.enqueue('notify.issue', { issueId, event: 'issue.synced' }, { tx });
  if ((await issueLinkCount(tx, issueId)) > 1) {
    await jobs.enqueue('sync.push-issue', { issueId }, { tx });
  }
  await pushIssuesRelatedTo(tx, jobs, issueId);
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

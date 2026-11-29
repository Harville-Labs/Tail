import type { IssueId } from '@tail/domain';
import { and, asc, eq, gt, not, notExists } from 'drizzle-orm';
import { comments, externalLinks, issueSyncTargets, issues } from '../db/schema/index.ts';
import { unlinkedSinceChosen } from '../services/sync-links.ts';
import type { SyncEnv } from './context.ts';

/**
 * Tail issues the provider is behind on, found from state rather than from jobs, so a push that
 * failed, ran out of retries, or died with the worker is still caught: linked issues edited since
 * their last sync, linked issues with comments not on the provider yet or edited since their
 * link's last sync, and issues chosen for this repository that were never pushed.
 */
export async function outboundBacklog(env: SyncEnv, limit: number): Promise<IssueId[]> {
  const { db } = env;
  const integrationId = env.integration.id;
  const issueLink = and(
    eq(externalLinks.integrationId, integrationId),
    eq(externalLinks.kind, 'issue'),
  );

  const edited = await db
    .select({ id: externalLinks.issueId })
    .from(externalLinks)
    .innerJoin(issues, eq(issues.id, externalLinks.issueId))
    .where(and(issueLink, gt(issues.updatedAt, externalLinks.updatedAt)))
    .limit(limit);

  const commentLinks = db
    .select({ id: externalLinks.id })
    .from(externalLinks)
    .where(
      and(
        eq(externalLinks.integrationId, integrationId),
        eq(externalLinks.kind, 'comment'),
        eq(externalLinks.commentId, comments.id),
      ),
    );
  const uncommented = await db
    .selectDistinct({ id: comments.issueId })
    .from(comments)
    .innerJoin(externalLinks, and(issueLink, eq(externalLinks.issueId, comments.issueId)))
    .where(notExists(commentLinks))
    .limit(limit);

  const editedComments = await db
    .selectDistinct({ id: comments.issueId })
    .from(comments)
    .innerJoin(
      externalLinks,
      and(
        eq(externalLinks.integrationId, integrationId),
        eq(externalLinks.kind, 'comment'),
        eq(externalLinks.commentId, comments.id),
      ),
    )
    .where(gt(comments.updatedAt, externalLinks.updatedAt))
    .limit(limit);

  const found = new Set<IssueId>([
    ...edited.flatMap((row) => (row.id ? [row.id] : [])),
    ...uncommented.map((row) => row.id),
    ...editedComments.map((row) => row.id),
  ]);
  const linked = db
    .select({ id: externalLinks.issueId })
    .from(externalLinks)
    .where(and(issueLink, eq(externalLinks.issueId, issueSyncTargets.issueId)));
  const unpushed = await db
    .select({ id: issueSyncTargets.issueId })
    .from(issueSyncTargets)
    .where(
      and(
        eq(issueSyncTargets.integrationId, integrationId),
        notExists(linked),
        not(unlinkedSinceChosen()),
      ),
    )
    .orderBy(asc(issueSyncTargets.createdAt))
    .limit(limit);
  for (const row of unpushed) found.add(row.id);
  return [...found];
}

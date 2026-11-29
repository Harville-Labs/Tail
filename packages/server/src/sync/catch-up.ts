import type { IssueId } from '@tail/domain';
import { and, eq, gt, gte, notExists, notInArray, sql } from 'drizzle-orm';
import { comments, externalLinks, issueEvents, issues } from '../db/schema/index.ts';
import type { SyncEnv } from './context.ts';

const PROVIDER_SOURCES = ['github', 'gitlab'] as const;

/**
 * Tail issues the provider is behind on, found from state rather than from jobs, so a push that
 * failed, ran out of retries, or died with the worker is still caught: linked issues edited since
 * their last sync, linked issues with comments not on the provider yet, and, when the integration
 * pushes new issues, issues made in Tail since it was connected that were never pushed.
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

  const found = new Set<IssueId>([
    ...edited.flatMap((row) => (row.id ? [row.id] : [])),
    ...uncommented.map((row) => row.id),
  ]);
  if (!env.integration.pushNewIssues) return [...found];

  const linked = db
    .select({ id: externalLinks.issueId })
    .from(externalLinks)
    .where(and(issueLink, eq(externalLinks.issueId, issues.id)));
  const unlinkedBefore = db
    .select({ id: issueEvents.id })
    .from(issueEvents)
    .where(
      and(
        eq(issueEvents.issueId, issues.id),
        eq(issueEvents.kind, 'sync.unlinked'),
        sql`${issueEvents.payload}->>'integrationId' = ${integrationId}`,
      ),
    );
  const unpushed = await db
    .select({ id: issues.id })
    .from(issues)
    .where(
      and(
        eq(issues.projectId, env.projectId),
        gte(issues.createdAt, env.integration.createdAt),
        notInArray(issues.source, [...PROVIDER_SOURCES]),
        notExists(linked),
        notExists(unlinkedBefore),
      ),
    )
    .orderBy(issues.createdAt)
    .limit(limit);
  for (const row of unpushed) found.add(row.id);
  return [...found];
}

import type { CommentId, IssueId } from '@tail/domain';
import { and, eq, inArray } from 'drizzle-orm';
import { externalLinks } from '../db/schema/index.ts';
import type { ExternalComment } from '../providers/types.ts';
import type { NewExternalLink } from '../services/index.ts';
import { linkComment } from '../services/sync-links.ts';
import type { SyncEnv } from './context.ts';

function linkFor(env: SyncEnv, comment: ExternalComment): NewExternalLink {
  return {
    integrationId: env.integration.id,
    externalId: comment.externalId,
    externalNumber: null,
    externalUrl: comment.url,
    baseSnapshot: { body: comment.body },
    externalUpdatedAt: comment.updatedAt,
  };
}

/**
 * Copies comments that exist on one side only to the other, and returns how many came into
 * Tail. A provider comment carrying the marker of an unlinked Tail comment is that comment,
 * created before a crash kept the link from being saved, so it is linked rather than copied.
 * Comments are append-only in Tail, so an edit to an already synced comment is not carried.
 */
export async function syncComments(
  env: SyncEnv,
  issueId: IssueId,
  issueExternalId: string,
): Promise<number> {
  const remote = await env.provider.listComments({ connection: env.connection, issueExternalId });
  const local = await env.services.comments.list(env.actor, issueId);
  const ids = local.map((comment) => comment.id);
  const links =
    ids.length === 0
      ? []
      : await env.db
          .select({ commentId: externalLinks.commentId, externalId: externalLinks.externalId })
          .from(externalLinks)
          .where(
            and(
              eq(externalLinks.integrationId, env.integration.id),
              eq(externalLinks.kind, 'comment'),
              inArray(externalLinks.commentId, ids),
            ),
          );
  const remoteLinked = new Set(links.map((link) => link.externalId));
  const localLinked = new Set<CommentId | null>(links.map((link) => link.commentId));
  const localIds = new Set<string>(ids);

  let imported = 0;
  for (const comment of remote) {
    if (remoteLinked.has(comment.externalId)) continue;
    const own =
      comment.tailId && localIds.has(comment.tailId) ? (comment.tailId as CommentId) : null;
    if (own && !localLinked.has(own)) {
      await env.db.transaction((tx) => linkComment(tx, own, linkFor(env, comment)));
      localLinked.add(own);
      continue;
    }
    if (comment.body.trim() === '') continue;
    await env.services.comments.create(
      env.actor,
      issueId,
      { body: comment.body, externalAuthor: comment.author },
      { link: linkFor(env, comment) },
    );
    imported += 1;
  }
  for (const comment of local) {
    if (localLinked.has(comment.id)) continue;
    const created = await env.provider.createComment({
      connection: env.connection,
      issueExternalId,
      body: comment.body,
      tailId: comment.id,
    });
    await env.db.transaction((tx) => linkComment(tx, comment.id, linkFor(env, created)));
  }
  return imported;
}

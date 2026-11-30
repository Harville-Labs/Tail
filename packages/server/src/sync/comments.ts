import { CommentFields, type CommentId, type IssueId, mergeComment } from '@tail/domain';
import { and, eq, inArray } from 'drizzle-orm';
import { commentTombstones, externalLinks } from '../db/schema/index.ts';
import type { JobPayload } from '../jobs/index.ts';
import type { ExternalComment } from '../providers/types.ts';
import type { CommentView, NewExternalLink } from '../services/index.ts';
import { recordSyncAudit } from '../services/sync-audit.ts';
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

type CommentLink = typeof externalLinks.$inferSelect;

/**
 * A linked comment the provider no longer lists was deleted there. Its link goes first, so
 * deleting the Tail comment queues the deletion of its copies in other repositories only.
 */
async function removeGone(env: SyncEnv, link: CommentLink, commentId: CommentId): Promise<void> {
  await env.db.delete(externalLinks).where(eq(externalLinks.id, link.id));
  await env.services.comments.remove(env.actor, commentId);
}

/**
 * Merges a linked comment's text against its base and writes each side what it is missing.
 * Returns whether Tail changed. A provider comment emptied of text is left alone, since a Tail
 * comment can't be empty.
 */
async function mergePair(
  env: SyncEnv,
  link: CommentLink,
  local: CommentView,
  remote: ExternalComment,
  issueExternalId: string,
): Promise<boolean> {
  const base = CommentFields.parse(link.baseSnapshot);
  const result = mergeComment(
    base,
    { fields: { body: local.body }, updatedAt: local.updatedAt },
    { fields: { body: remote.body }, updatedAt: remote.updatedAt },
  );
  const toLocal = result.toLocal.body;
  if (toLocal !== undefined && toLocal.trim() === '') return false;
  let updatedAt = remote.updatedAt;
  if (result.toRemote.body !== undefined) {
    const saved = await env.provider.updateComment({
      connection: env.connection,
      issueExternalId,
      externalId: remote.externalId,
      body: result.toRemote.body,
    });
    updatedAt = saved.updatedAt;
  }
  if (toLocal !== undefined)
    await env.services.comments.update(env.actor, local.id, { body: toLocal });
  const unchanged = toLocal === undefined && result.toRemote.body === undefined;
  const current = result.nextBase.body === base.body && link.updatedAt >= local.updatedAt;
  if (unchanged && current) return false;
  await env.db
    .update(externalLinks)
    .set({ baseSnapshot: result.nextBase, externalUpdatedAt: updatedAt })
    .where(eq(externalLinks.id, link.id));
  return toLocal !== undefined;
}

/**
 * Makes the issue's comments the same on both sides, and returns how many Tail comments it
 * created, changed, or deleted. Linked pairs merge their text against the base; a linked comment
 * the provider no longer lists is deleted in Tail, which only a listing that succeeded can show.
 * Comments on one side only are copied to the other. A provider comment carrying the marker of
 * an unlinked Tail comment is that comment, created before a crash kept the link from being
 * saved, so it is linked rather than copied.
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
          .select()
          .from(externalLinks)
          .where(
            and(
              eq(externalLinks.integrationId, env.integration.id),
              eq(externalLinks.kind, 'comment'),
              inArray(externalLinks.commentId, ids),
            ),
          );
  const buried =
    remote.length === 0
      ? []
      : await env.db
          .select({ externalId: commentTombstones.externalId })
          .from(commentTombstones)
          .where(
            and(
              eq(commentTombstones.integrationId, env.integration.id),
              inArray(
                commentTombstones.externalId,
                remote.map((comment) => comment.externalId),
              ),
            ),
          );
  const remoteById = new Map(remote.map((comment) => [comment.externalId, comment]));
  const localById = new Map(local.map((comment) => [comment.id, comment]));
  const remoteLinked = new Set([
    ...links.map((link) => link.externalId),
    ...buried.map((row) => row.externalId),
  ]);
  const localLinked = new Set<CommentId | null>(links.map((link) => link.commentId));
  const localIds = new Set<string>(ids);

  let changed = 0;
  for (const link of links) {
    const mine = link.commentId ? localById.get(link.commentId) : undefined;
    if (!mine) continue;
    const theirs = remoteById.get(link.externalId);
    if (!theirs) {
      await removeGone(env, link, mine.id);
      changed += 1;
    } else if (await mergePair(env, link, mine, theirs, issueExternalId)) {
      changed += 1;
    }
  }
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
    changed += 1;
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
  return changed;
}

/**
 * Deletes a deleted Tail comment's copy in one repository. A copy the provider refuses to delete,
 * such as another person's GitLab note under a role that can't delete it, stays there; its
 * tombstone keeps sync from importing it again, and the first refusal is audited.
 */
export async function deleteRemoteComment(
  env: SyncEnv,
  payload: JobPayload<'sync.delete-comment'>,
): Promise<void> {
  const result = await env.provider.deleteComment({
    connection: env.connection,
    issueExternalId: payload.issueExternalId,
    externalId: payload.externalId,
  });
  if (result === 'deleted') return;
  const [first] = await env.db
    .insert(commentTombstones)
    .values({ integrationId: env.integration.id, externalId: payload.externalId, refused: true })
    .onConflictDoUpdate({
      target: [commentTombstones.integrationId, commentTombstones.externalId],
      set: { refused: true },
      setWhere: eq(commentTombstones.refused, false),
    })
    .returning();
  if (!first) return;
  await recordSyncAudit(env.db, {
    projectId: env.projectId,
    integrationId: env.integration.id,
    kind: 'comment.delete_refused',
    subject: payload.subject,
    externalUrl: payload.externalUrl,
  });
}

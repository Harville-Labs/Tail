import {
  type Actor,
  allows,
  type CommentId,
  type IssueId,
  type Source,
  type UserId,
} from '@tail/domain';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '../db/client.ts';
import {
  attachments,
  comments,
  commentTombstones,
  externalLinks,
  issues,
  projects,
  user,
} from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { recordActivity } from './activity.ts';
import { claimAttachments } from './attachments.ts';
import { authorize, issueProjectId, type ServiceContext } from './context.ts';
import { ForbiddenError, InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { sourceFor } from './issue-source.ts';
import type { UserRef } from './issue-view.ts';
import { assertCanLink, isSynced, linkComment, type NewExternalLink } from './sync-links.ts';

const CommentBody = z.string().trim().min(1).max(65536);

export const CreateCommentInput = z.object({
  body: CommentBody,
  externalAuthor: z.string().trim().min(1).max(200).optional(),
});
export const UpdateCommentInput = z.object({ body: CommentBody });

export type CommentView = {
  id: CommentId;
  issueId: IssueId;
  author: UserRef | null;
  externalAuthor: string | null;
  body: string;
  source: Source;
  createdAt: Date;
  updatedAt: Date;
};

type CommentRow = typeof comments.$inferSelect;

/**
 * Queues the deletion of the comment's copy in each repository it was synced to, and tombstones
 * each copy so a pull never imports it again. The links cascade with the comment, so they are
 * read first, each with its issue's id there.
 */
async function queueRemoteDeletes(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  comment: CommentRow,
): Promise<void> {
  const copies = await tx
    .select({
      integrationId: externalLinks.integrationId,
      externalId: externalLinks.externalId,
      externalUrl: externalLinks.externalUrl,
    })
    .from(externalLinks)
    .where(and(eq(externalLinks.commentId, comment.id), eq(externalLinks.kind, 'comment')));
  if (copies.length === 0) return;
  const issueCopies = await tx
    .select({ integrationId: externalLinks.integrationId, externalId: externalLinks.externalId })
    .from(externalLinks)
    .where(and(eq(externalLinks.issueId, comment.issueId), eq(externalLinks.kind, 'issue')));
  const [issue] = await tx
    .select({ number: issues.number, title: issues.title, projectKey: projects.key })
    .from(issues)
    .innerJoin(projects, eq(projects.id, issues.projectId))
    .where(eq(issues.id, comment.issueId));
  const subject = `Comment on ${issue ? `${issue.projectKey}-${issue.number} ${issue.title}` : 'a deleted issue'}`;
  for (const copy of copies) {
    const issueCopy = issueCopies.find((link) => link.integrationId === copy.integrationId);
    if (!issueCopy) continue;
    await tx
      .insert(commentTombstones)
      .values({ integrationId: copy.integrationId, externalId: copy.externalId })
      .onConflictDoNothing();
    await jobs.enqueue(
      'sync.delete-comment',
      { ...copy, issueExternalId: issueCopy.externalId, subject },
      { tx },
    );
  }
}

export function commentService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

  /**
   * Loads a comment for a change, checking that the actor may make it: sync with `syncAction`,
   * its author with `comment.edit_own`, or anyone with `otherAction` when there is one.
   */
  async function forChange(
    actor: Actor,
    commentId: CommentId,
    syncAction: 'comment.edit' | 'comment.delete',
    otherAction: 'comment.delete' | null,
  ) {
    const [row] = await db.select().from(comments).where(eq(comments.id, commentId));
    if (!row) throw new NotFoundError('Comment not found.');
    const projectId = await issueProjectId(db, row.issueId);
    const { access } = await authorize(db, actor, projectId, 'comment.read');
    const own = actor.kind === 'user' && row.authorId === actor.userId;
    const allowed =
      actor.kind === 'sync'
        ? allows(access, syncAction)
        : (own && allows(access, 'comment.edit_own')) ||
          (otherAction !== null && allows(access, otherAction));
    if (!allowed) {
      throw new ForbiddenError(
        otherAction
          ? 'You may delete only your own comments, unless you maintain this project.'
          : 'You may edit only your own comments.',
      );
    }
    return { row, projectId };
  }

  async function list(actor: Actor, issueId: IssueId): Promise<CommentView[]> {
    await authorize(db, actor, await issueProjectId(db, issueId), 'comment.read');
    const rows = await db
      .select({ comment: comments, authorName: user.name })
      .from(comments)
      .leftJoin(user, eq(user.id, comments.authorId))
      .where(eq(comments.issueId, issueId))
      .orderBy(asc(comments.createdAt), asc(comments.id));
    return rows.map(({ comment, authorName }) => toView(comment, authorName));
  }

  return {
    list,

    async create(
      actor: Actor,
      issueId: IssueId,
      input: z.input<typeof CreateCommentInput>,
      options: { link?: NewExternalLink } = {},
    ): Promise<CommentView> {
      const projectId = await issueProjectId(db, issueId);
      await authorize(db, actor, projectId, 'comment.create');
      assertCanLink(actor, options.link);
      const data = parseInput(CreateCommentInput, input);
      if (data.externalAuthor !== undefined && actor.kind !== 'sync') {
        throw new InvalidInputError('externalAuthor is only accepted from sync.');
      }
      const source = await sourceFor(db, actor);
      const row = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(comments)
          .values({
            issueId,
            authorId: actor.kind === 'user' ? actor.userId : null,
            externalAuthor: data.externalAuthor ?? null,
            body: data.body,
            source,
          })
          .returning();
        if (!inserted) throw new Error('Inserting the comment returned no row.');
        await recordActivity(tx, ctx, {
          projectId,
          issueId,
          actor,
          kind: 'comment.created',
          payload: { commentId: inserted.id },
        });
        await claimAttachments(
          tx,
          actor,
          projectId,
          { issueId, commentId: inserted.id },
          data.body,
        );
        if (options.link) await linkComment(tx, inserted.id, options.link);
        if (actor.kind !== 'sync' && (await isSynced(tx, issueId))) {
          await jobs.enqueue('sync.push-issue', { issueId }, { tx });
        }
        return inserted;
      });
      const authorName = actor.kind === 'user' ? await nameOf(actor.userId) : null;
      return toView(row, authorName);
    },

    /**
     * Changes a comment's text: its author's own, or any comment for sync. A synced comment's
     * copies get the new text at the next push.
     */
    async update(
      actor: Actor,
      commentId: CommentId,
      input: z.input<typeof UpdateCommentInput>,
    ): Promise<CommentView> {
      const { row, projectId } = await forChange(actor, commentId, 'comment.edit', null);
      const data = parseInput(UpdateCommentInput, input);
      const updated =
        data.body === row.body
          ? row
          : await db.transaction(async (tx) => {
              const [saved] = await tx
                .update(comments)
                .set({ body: data.body, updatedAt: new Date() })
                .where(eq(comments.id, commentId))
                .returning();
              if (!saved) throw new NotFoundError('Comment not found.');
              await recordActivity(tx, ctx, {
                projectId,
                issueId: row.issueId,
                actor,
                kind: 'comment.edited',
                payload: { commentId },
              });
              await claimAttachments(
                tx,
                actor,
                projectId,
                { issueId: row.issueId, commentId },
                data.body,
              );
              if (actor.kind !== 'sync' && (await isSynced(tx, row.issueId))) {
                await jobs.enqueue('sync.push-issue', { issueId: row.issueId }, { tx });
              }
              return saved;
            });
      return toView(updated, updated.authorId ? await nameOf(updated.authorId) : null);
    },

    /**
     * Deletes a comment: its author's own, any comment for a maintainer, or one sync found
     * deleted on a provider. Its copies in GitHub and GitLab are deleted too, and its
     * attachments are cleaned up.
     */
    async remove(actor: Actor, commentId: CommentId): Promise<void> {
      const { row, projectId } = await forChange(
        actor,
        commentId,
        'comment.delete',
        'comment.delete',
      );
      await db.transaction(async (tx) => {
        await queueRemoteDeletes(tx, jobs, row);
        await tx
          .update(attachments)
          .set({ issueId: null })
          .where(eq(attachments.commentId, commentId));
        await tx.delete(comments).where(eq(comments.id, commentId));
        await recordActivity(tx, ctx, {
          projectId,
          issueId: row.issueId,
          actor,
          kind: 'comment.deleted',
          payload: { commentId },
        });
        await jobs.enqueue('attachments.cleanup', {}, { tx });
      });
    },
  };

  async function nameOf(userId: UserId): Promise<string | null> {
    const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, userId));
    return row?.name ?? null;
  }
}

function toView(row: typeof comments.$inferSelect, authorName: string | null): CommentView {
  return {
    id: row.id,
    issueId: row.issueId,
    author: row.authorId && authorName !== null ? { id: row.authorId, name: authorName } : null,
    externalAuthor: row.externalAuthor,
    body: row.body,
    source: row.source,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export type CommentService = ReturnType<typeof commentService>;

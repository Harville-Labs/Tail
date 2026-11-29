import {
  type Actor,
  actorRef,
  type CommentId,
  type IssueId,
  type Source,
  type UserId,
} from '@tail/domain';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { comments, issueEvents, user } from '../db/schema/index.ts';
import { claimAttachments } from './attachments.ts';
import { authorize, issueProjectId, type ServiceContext } from './context.ts';
import { InvalidInputError, parseInput } from './errors.ts';
import { sourceFor } from './issue-source.ts';
import type { UserRef } from './issue-view.ts';
import { assertCanLink, isSynced, linkComment, type NewExternalLink } from './sync-links.ts';

export const CreateCommentInput = z.object({
  body: z.string().trim().min(1).max(65536),
  externalAuthor: z.string().trim().min(1).max(200).optional(),
});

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

export function commentService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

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
        await tx.insert(issueEvents).values({
          issueId,
          actor: actorRef(actor),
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

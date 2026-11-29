import { randomBytes } from 'node:crypto';
import {
  type Actor,
  AttachmentFilename,
  AttachmentId,
  type AttachmentKind,
  allows,
  attachmentMarkdown,
  attachmentPath,
  type CommentId,
  type IssueId,
  type ProjectId,
  referencedAttachmentIds,
} from '@tail/domain';
import { and, asc, eq, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm';
import {
  ALLOWED_KINDS,
  isImage,
  isVideo,
  SNIFF_BYTES,
  sniffContentType,
} from '../attachments/content.ts';
import { capped, peek, TooLargeError } from '../attachments/stream.ts';
import { sweepOrphanBlobs } from '../attachments/sweep.ts';
import type { ByteRange } from '../blobs/index.ts';
import type { Executor, Transaction } from '../db/client.ts';
import { attachments } from '../db/schema/index.ts';
import {
  authorize,
  issueProjectId,
  loadAccess,
  requireUser,
  type ServiceContext,
} from './context.ts';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  PayloadTooLargeError,
  parseInput,
} from './errors.ts';

export type AttachmentView = {
  id: AttachmentId;
  issueId: IssueId | null;
  commentId: CommentId | null;
  filename: string;
  contentType: string;
  kind: AttachmentKind;
  sizeBytes: number;
  url: string;
  markdown: string;
  createdAt: Date;
};

export type OpenAttachment = {
  attachment: AttachmentView;
  read(range?: ByteRange): Promise<ReadableStream<Uint8Array>>;
};

export type UploadInput = {
  filename: string;
  body: ReadableStream<Uint8Array>;
  declaredSize?: number | null;
};

const PENDING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const CLEANUP_BATCH = 200;
const SWEEP_KEYS = 2000;

type Row = typeof attachments.$inferSelect;

function kindOf(contentType: string): AttachmentKind {
  if (isImage(contentType)) return 'image';
  if (isVideo(contentType)) return 'video';
  return 'file';
}

function toView(row: Row): AttachmentView {
  const kind = kindOf(row.contentType);
  return {
    id: row.id,
    issueId: row.issueId,
    commentId: row.commentId,
    filename: row.filename,
    contentType: row.contentType,
    kind,
    sizeBytes: row.sizeBytes,
    url: attachmentPath(row.id, row.filename),
    markdown: attachmentMarkdown({ id: row.id, filename: row.filename, kind }),
    createdAt: row.createdAt,
  };
}

/**
 * Attaches the caller's pending uploads that `body` links to. Runs in the transaction that saves
 * the issue or comment, so an upload is attached exactly when the text that shows it is saved.
 */
export async function claimAttachments(
  tx: Transaction,
  actor: Actor,
  projectId: ProjectId,
  target: { issueId: IssueId; commentId?: CommentId },
  body: string,
): Promise<void> {
  if (actor.kind !== 'user') return;
  const ids = referencedAttachmentIds(body).map((id) => AttachmentId.parse(id));
  if (ids.length === 0) return;
  await tx
    .update(attachments)
    .set({ issueId: target.issueId, commentId: target.commentId ?? null, attachedAt: new Date() })
    .where(
      and(
        inArray(attachments.id, ids),
        eq(attachments.projectId, projectId),
        eq(attachments.uploaderId, actor.userId),
        isNull(attachments.attachedAt),
      ),
    );
}

export function attachmentService(ctx: ServiceContext) {
  const { db, blobs, config } = ctx;
  const limit = config.attachmentMaxBytes;
  const tooLarge = () =>
    new PayloadTooLargeError(
      `Attachments can be at most ${formatBytes(limit)}. Shrink the file or ask an admin to raise ATTACHMENT_MAX_BYTES.`,
    );

  async function readable(executor: Executor, actor: Actor, row: Row): Promise<boolean> {
    if (row.attachedAt === null) return actor.kind === 'user' && actor.userId === row.uploaderId;
    if (row.issueId === null) return false;
    return allows(await loadAccess(executor, actor, row.projectId), 'issue.read');
  }

  return {
    /** The most bytes one attachment may have, from ATTACHMENT_MAX_BYTES. */
    maxBytes: limit,

    /** Streams an upload into storage, capped at ATTACHMENT_MAX_BYTES. It stays pending until a saved body links to it. */
    async upload(actor: Actor, projectId: ProjectId, input: UploadInput): Promise<AttachmentView> {
      const uploader = requireUser(actor, 'upload attachments');
      const { project, access } = await authorize(db, actor, projectId, 'issue.read');
      if (!allows(access, 'issue.create') && !allows(access, 'comment.create')) {
        throw new ForbiddenError('You may not attach files in this project.');
      }
      if (project.archivedAt) throw new ConflictError('This project is archived.');
      const filename = parseInput(AttachmentFilename, input.filename);
      if (input.declaredSize != null && input.declaredSize > limit) {
        await input.body.cancel();
        throw tooLarge();
      }

      const { head, body } = await peek(input.body, SNIFF_BYTES);
      if (head.byteLength === 0) {
        await body.cancel();
        throw new InvalidInputError('The file is empty.');
      }
      const contentType = await sniffContentType(head, filename);
      if (!contentType) {
        await body.cancel();
        throw new InvalidInputError(`Tail accepts ${ALLOWED_KINDS}. This file is none of those.`);
      }

      const storageKey = randomBytes(16).toString('hex');
      let sizeBytes: number;
      try {
        sizeBytes = await blobs.put(storageKey, capped(body, limit), { contentType });
      } catch (caught) {
        await blobs.delete(storageKey);
        if (hitCap(caught)) throw tooLarge();
        throw caught;
      }
      try {
        const [row] = await db
          .insert(attachments)
          .values({
            projectId,
            uploaderId: uploader.userId,
            filename,
            contentType,
            sizeBytes,
            storageKey,
          })
          .returning();
        if (!row) throw new Error('Inserting the attachment returned no row.');
        return toView(row);
      } catch (caught) {
        await blobs.delete(storageKey);
        throw caught;
      }
    },

    /** The issue's attachments and its comments', oldest first. */
    async list(actor: Actor, issueId: IssueId): Promise<AttachmentView[]> {
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      const rows = await db
        .select()
        .from(attachments)
        .where(eq(attachments.issueId, issueId))
        .orderBy(asc(attachments.createdAt), asc(attachments.id));
      return rows.map(toView);
    },

    /**
     * Checks access and returns a reader for the bytes. An attachment the actor may not read is
     * not found, the same as one that does not exist.
     */
    async open(actor: Actor, attachmentId: string): Promise<OpenAttachment> {
      const id = AttachmentId.safeParse(attachmentId);
      const [row] = id.success
        ? await db.select().from(attachments).where(eq(attachments.id, id.data))
        : [];
      if (!row || !(await readable(db, actor, row))) {
        throw new NotFoundError('Attachment not found.');
      }
      return {
        attachment: toView(row),
        async read(range) {
          const stream = await blobs.get(row.storageKey, range);
          if (!stream) throw new NotFoundError('Attachment not found.');
          return stream;
        },
      };
    },

    /**
     * Deletes uploads never attached within 24 hours and attachments whose issue was deleted,
     * blob first, so a run cut short is finished by the next, then sweeps part of the store for
     * day-old objects with no row. Returns how many attachments and orphans it removed.
     */
    async cleanup(now: Date = new Date()): Promise<number> {
      const cutoff = new Date(now.getTime() - PENDING_LIFETIME_MS);
      let removed = 0;
      for (;;) {
        const doomed = await db
          .select({ id: attachments.id, storageKey: attachments.storageKey })
          .from(attachments)
          .where(
            and(
              isNull(attachments.issueId),
              or(isNotNull(attachments.attachedAt), lt(attachments.createdAt, cutoff)),
            ),
          )
          .limit(CLEANUP_BATCH);
        for (const row of doomed) {
          await blobs.delete(row.storageKey);
          await db.delete(attachments).where(eq(attachments.id, row.id));
        }
        removed += doomed.length;
        if (doomed.length < CLEANUP_BATCH) break;
      }
      const start = randomBytes(16).toString('hex');
      return removed + (await sweepOrphanBlobs(db, blobs, { cutoff, start, maxKeys: SWEEP_KEYS }));
    },
  };
}

function hitCap(caught: unknown): boolean {
  for (let e: unknown = caught; e instanceof Error; e = e.cause) {
    if (e instanceof TooLargeError) return true;
  }
  return false;
}

function formatBytes(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return mib >= 1 ? `${Number(mib.toFixed(1))} MiB` : `${Math.ceil(bytes / 1024)} KiB`;
}

export type AttachmentService = ReturnType<typeof attachmentService>;

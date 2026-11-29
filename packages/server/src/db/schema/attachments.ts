import type { AttachmentId, CommentId, IssueId, ProjectId, UserId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import { bigint, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id } from './columns.ts';
import { comments, issues } from './issues.ts';
import { projects } from './projects.ts';

export const attachments = pgTable(
  'attachments',
  {
    id: id().$type<AttachmentId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .references(() => issues.id, { onDelete: 'set null' }),
    commentId: uuid('comment_id')
      .$type<CommentId>()
      .references(() => comments.id, { onDelete: 'set null' }),
    uploaderId: uuid('uploader_id')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    storageKey: text('storage_key').notNull().unique(),
    createdAt: createdAt(),
    attachedAt: timestamp('attached_at', { withTimezone: true }),
  },
  (t) => [
    index('attachments_issue_idx').on(t.issueId),
    index('attachments_unattached_idx').on(t.createdAt).where(sql`${t.issueId} is null`),
  ],
);

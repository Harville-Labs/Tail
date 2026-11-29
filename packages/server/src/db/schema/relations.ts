import type { IssueId, StatusId, UserId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import { check, index, pgTable, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id } from './columns.ts';
import { relationKind } from './enums.ts';
import { issues } from './issues.ts';
import { projectStatuses } from './statuses.ts';

/**
 * `from` blocks or duplicates `to`. "Blocked by" and "duplicated by" are the same rows read from
 * `to`. The two issues may be in different projects.
 */
export const issueRelations = pgTable(
  'issue_relations',
  {
    id: id(),
    fromIssueId: uuid('from_issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    toIssueId: uuid('to_issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    kind: relationKind('kind').notNull(),
    /** For a duplicate: the status `from` had before it was closed as one, restored on undo. */
    previousStatusId: uuid('previous_status_id')
      .$type<StatusId>()
      .references(() => projectStatuses.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('issue_relations_unique').on(t.fromIssueId, t.toIssueId, t.kind),
    uniqueIndex('issue_relations_one_duplicate')
      .on(t.fromIssueId)
      .where(sql`${t.kind} = 'duplicates'`),
    index('issue_relations_to_idx').on(t.toIssueId),
    check('issue_relations_not_self', sql`${t.fromIssueId} <> ${t.toIssueId}`),
  ],
);

import type { MembershipId, ProjectId, ProjectKey, UserId } from '@tail/domain';
import { integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id, updatedAt } from './columns.ts';
import { projectRole } from './enums.ts';

export const projects = pgTable('projects', {
  id: id().$type<ProjectId>(),
  key: text('key').$type<ProjectKey>().notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  nextIssueNumber: integer('next_issue_number').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});

export const memberships = pgTable(
  'memberships',
  {
    id: id().$type<MembershipId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: projectRole('role').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('memberships_project_user_unique').on(t.projectId, t.userId)],
);

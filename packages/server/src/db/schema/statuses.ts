import type { ProjectId, StatusId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import { integer, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.ts';
import { statusCategory } from './enums.ts';
import { projects } from './projects.ts';

export const projectStatuses = pgTable(
  'project_statuses',
  {
    id: id().$type<StatusId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: statusCategory('category').notNull(),
    color: text('color').notNull(),
    position: integer('position').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('project_statuses_project_name_unique').on(t.projectId, sql`lower(${t.name})`),
    unique('project_statuses_project_id_unique').on(t.projectId, t.id),
  ],
);

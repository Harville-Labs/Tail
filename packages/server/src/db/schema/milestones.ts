import type { MilestoneId, ProjectId } from '@tail/domain';
import { date, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.ts';
import { milestoneState } from './enums.ts';
import { projects } from './projects.ts';

export const milestones = pgTable(
  'milestones',
  {
    id: id().$type<MilestoneId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    dueDate: date('due_date', { mode: 'string' }),
    state: milestoneState('state').notNull().default('open'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('milestones_project_title_unique').on(t.projectId, t.title)],
);

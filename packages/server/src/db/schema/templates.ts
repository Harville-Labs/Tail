import type { LabelId, ProjectId, StatusId, TemplateId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.ts';
import { issuePriority, issueType } from './enums.ts';
import { projects } from './projects.ts';
import { projectStatuses } from './statuses.ts';

export const issueTemplates = pgTable(
  'issue_templates',
  {
    id: id().$type<TemplateId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    titlePrefix: text('title_prefix').notNull().default(''),
    body: text('body').notNull().default(''),
    type: issueType('type'),
    priority: issuePriority('priority'),
    labelIds: uuid('label_ids').array().$type<LabelId[]>().notNull().default([]),
    statusId: uuid('status_id')
      .$type<StatusId>()
      .references(() => projectStatuses.id, { onDelete: 'set null' }),
    position: integer('position').notNull(),
    archived: boolean('archived').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('issue_templates_project_name_unique').on(t.projectId, sql`lower(${t.name})`),
    index('issue_templates_project_position_idx').on(t.projectId, t.position),
  ],
);

import type { ProjectId, SavedViewId, UserId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id, updatedAt } from './columns.ts';
import { viewPage } from './enums.ts';
import { projects } from './projects.ts';

/**
 * A named set of filters for one page. `query` is the page's URL query string as saved, so a
 * filter added later works in a view without a schema change. A My issues view has no project;
 * only a project's views can be shared with its members.
 */
export const savedViews = pgTable(
  'saved_views',
  {
    id: id().$type<SavedViewId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .$type<UserId>()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    shared: boolean('shared').notNull().default(false),
    page: viewPage('page').notNull(),
    name: text('name').notNull(),
    query: text('query').notNull().default(''),
    position: integer('position').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('saved_views_project_idx').on(t.projectId, t.page),
    index('saved_views_owner_idx').on(t.ownerId, t.page),
    check('saved_views_page_project', sql`(${t.page} = 'my-issues') = (${t.projectId} is null)`),
    check('saved_views_shared_project', sql`not ${t.shared} or ${t.projectId} is not null`),
  ],
);

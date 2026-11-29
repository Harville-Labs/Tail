import type { CycleId, CycleStats, IssueId, ProjectId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './columns.ts';
import { issues } from './issues.ts';
import { projects } from './projects.ts';

/** A project's cycle settings. A project with no row has cycles off. */
export const cycleSettings = pgTable(
  'cycle_settings',
  {
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .primaryKey()
      .references(() => projects.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    lengthWeeks: integer('length_weeks').notNull().default(2),
    startWeekday: integer('start_weekday').notNull().default(1),
    upcoming: integer('upcoming').notNull().default(2),
    cooldownDays: integer('cooldown_days').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('cycle_settings_length_check', sql`${t.lengthWeeks} between 1 and 4`),
    check('cycle_settings_weekday_check', sql`${t.startWeekday} between 1 and 7`),
    check('cycle_settings_upcoming_check', sql`${t.upcoming} between 1 and 6`),
    check('cycle_settings_cooldown_check', sql`${t.cooldownDays} between 0 and 14`),
  ],
);

export const cycles = pgTable(
  'cycles',
  {
    id: id().$type<CycleId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    name: text('name').notNull().default(''),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }).notNull(),
    /** When the issues it started with were recorded. */
    scopeRecordedAt: timestamp('scope_recorded_at', { withTimezone: true }),
    /** When it ended and its open issues moved on; `stats` is set at the same time. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    stats: jsonb('stats').$type<CycleStats>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('cycles_project_number_unique').on(t.projectId, t.number),
    check('cycles_dates_check', sql`${t.startDate} <= ${t.endDate}`),
  ],
);

/** The issues a cycle had when it started, for its scope-at-start figure. */
export const cycleStartIssues = pgTable(
  'cycle_start_issues',
  {
    cycleId: uuid('cycle_id')
      .$type<CycleId>()
      .notNull()
      .references(() => cycles.id, { onDelete: 'cascade' }),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.cycleId, t.issueId] })],
);

/**
 * A cycle's scope and completed counts for one day, kept by the daily job for burndown and
 * burnup charts. The last run of a day wins, and the end day is rewritten when the cycle ends.
 */
export const cycleDays = pgTable(
  'cycle_days',
  {
    cycleId: uuid('cycle_id')
      .$type<CycleId>()
      .notNull()
      .references(() => cycles.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    scopeIssues: integer('scope_issues').notNull(),
    scopePoints: integer('scope_points'),
    completedIssues: integer('completed_issues').notNull(),
    completedPoints: integer('completed_points'),
  },
  (t) => [primaryKey({ columns: [t.cycleId, t.date] })],
);

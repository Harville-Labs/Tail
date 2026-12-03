import type {
  ActorRef,
  BulkActionId,
  CommentId,
  CycleId,
  ExternalAuthor,
  FieldDiff,
  IntakeMetaEntry,
  IssueEventId,
  IssueEventKind,
  IssueId,
  LabelId,
  MilestoneId,
  ProjectId,
  StatusId,
  TemplateId,
  UserId,
} from '@tail/domain';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.ts';
import { createdAt, id, updatedAt } from './columns.ts';
import { cycles } from './cycles.ts';
import { issuePriority, issueType, source } from './enums.ts';
import { milestones } from './milestones.ts';
import { projects } from './projects.ts';
import { projectStatuses } from './statuses.ts';
import { issueTemplates } from './templates.ts';

export const issues = pgTable(
  'issues',
  {
    id: id().$type<IssueId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    statusId: uuid('status_id').$type<StatusId>().notNull(),
    /** An issue in the same project; the service refuses loops. */
    parentId: uuid('parent_id')
      .$type<IssueId>()
      .references((): AnyPgColumn => issues.id, { onDelete: 'set null' }),
    priority: issuePriority('priority').notNull().default('none'),
    type: issueType('type').notNull().default('task'),
    assigneeId: uuid('assignee_id')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    milestoneId: uuid('milestone_id')
      .$type<MilestoneId>()
      .references(() => milestones.id, { onDelete: 'set null' }),
    dueDate: date('due_date', { mode: 'string' }),
    estimate: integer('estimate'),
    cycleId: uuid('cycle_id')
      .$type<CycleId>()
      .references(() => cycles.id, { onDelete: 'set null' }),
    reporterId: uuid('reporter_id')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    reporterEmail: text('reporter_email'),
    intakeMeta: jsonb('intake_meta').$type<IntakeMetaEntry[]>(),
    externalAuthor: jsonb('external_author').$type<ExternalAuthor>(),
    source: source('source').notNull(),
    templateId: uuid('template_id')
      .$type<TemplateId>()
      .references(() => issueTemplates.id, { onDelete: 'set null' }),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    unique('issues_project_number_unique').on(t.projectId, t.number),
    index('issues_project_status_idx').on(t.projectId, t.statusId),
    index('issues_assignee_idx').on(t.assigneeId),
    index('issues_milestone_idx').on(t.milestoneId),
    index('issues_cycle_idx').on(t.cycleId),
    check('issues_estimate_check', sql`${t.estimate} >= 0`),
    index('issues_parent_idx').on(t.parentId),
    foreignKey({
      name: 'issues_status_fk',
      columns: [t.projectId, t.statusId],
      foreignColumns: [projectStatuses.projectId, projectStatuses.id],
    }),
  ],
);

export const labels = pgTable(
  'labels',
  {
    id: id().$type<LabelId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull(),
    description: text('description').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('labels_project_name_unique').on(t.projectId, t.name)],
);

export const issueLabels = pgTable(
  'issue_labels',
  {
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    labelId: uuid('label_id')
      .$type<LabelId>()
      .notNull()
      .references(() => labels.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.issueId, t.labelId] }),
    index('issue_labels_label_idx').on(t.labelId),
  ],
);

export const comments = pgTable(
  'comments',
  {
    id: id().$type<CommentId>(),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .$type<UserId>()
      .references(() => user.id, { onDelete: 'set null' }),
    externalAuthor: text('external_author'),
    body: text('body').notNull(),
    source: source('source').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('comments_issue_idx').on(t.issueId, t.createdAt)],
);

/**
 * One bulk action: who changed which fields on which issues, kept so the fan-out can group its
 * events and Undo can revert exactly those fields.
 */
export const bulkActions = pgTable(
  'bulk_actions',
  {
    id: id().$type<BulkActionId>(),
    projectId: uuid('project_id')
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    actor: jsonb('actor').$type<ActorRef>().notNull(),
    kind: text('kind').$type<'update' | 'delete' | 'undo'>().notNull(),
    /** What changed, as phrases like "status to Done", for the inbox and email. */
    phrases: text('phrases').array().notNull(),
    /** Each changed issue and its field diff, in the order applied. */
    items: jsonb('items').$type<{ issueId: IssueId; diff: FieldDiff }[]>().notNull(),
    undoOf: uuid('undo_of')
      .$type<BulkActionId>()
      .references((): AnyPgColumn => bulkActions.id, { onDelete: 'set null' }),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('bulk_actions_project_idx').on(t.projectId, t.createdAt)],
);

export const issueEvents = pgTable(
  'issue_events',
  {
    id: id().$type<IssueEventId>(),
    issueId: uuid('issue_id')
      .$type<IssueId>()
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    actor: jsonb('actor').$type<ActorRef>().notNull(),
    kind: text('kind').$type<IssueEventKind>().notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    /** The bulk action this event is part of; its fan-out is grouped with the others. */
    bulkActionId: uuid('bulk_action_id')
      .$type<BulkActionId>()
      .references(() => bulkActions.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('issue_events_issue_idx').on(t.issueId, t.createdAt),
    index('issue_events_bulk_idx').on(t.bulkActionId).where(sql`bulk_action_id is not null`),
  ],
);

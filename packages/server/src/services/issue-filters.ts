import {
  addDays,
  CycleRefInput,
  DUE_SOON_DAYS,
  DueDate,
  IssuePriority,
  IssueType,
  type ProjectId,
  type ProjectStatus,
  StatusCategory,
  SyncState,
  UserId,
} from '@tail/domain';
import {
  and,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import {
  cycles,
  issueLabels,
  issueRelations,
  issues,
  labels,
  milestones,
  projectStatuses,
} from '../db/schema/index.ts';
import { MilestoneInput } from './milestones.ts';
import { findStatus, StatusInput } from './statuses.ts';

export const DUE_FILTERS = ['overdue', 'soon', 'set', 'none'] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

export const ListIssuesInput = z.object({
  /** Status ids or names. */
  status: z.array(StatusInput).max(50).optional(),
  category: z.array(StatusCategory).optional(),
  state: SyncState.optional(),
  priority: z.array(IssuePriority).optional(),
  type: z.array(IssueType).optional(),
  assigneeId: UserId.nullable().optional(),
  label: z.string().trim().min(1).optional(),
  labels: z.array(z.string().trim().min(1)).max(10).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  /** A milestone id or title; null means issues with no milestone. */
  milestone: MilestoneInput.nullable().optional(),
  /** `current`, a cycle number, or a cycle id; null means issues in no cycle. */
  cycle: CycleRefInput.nullable().optional(),
  /** `overdue` and `soon` match open issues only; `set` and `none` match any. */
  due: z.enum(DUE_FILTERS).optional(),
  /** The caller's date for `due` and the current cycle; today in UTC when omitted. */
  today: DueDate.optional(),
  /** `due` sorts by due date, soonest first and undated last; its cursor is an offset. */
  sort: z.enum(['number', 'due']).default('number'),
  /** Only sub-issues (true) or only top-level issues (false). */
  hasParent: z.boolean().optional(),
  /** Only issues with sub-issues (true) or without (false). */
  epic: z.boolean().optional(),
  /** Only issues an open issue blocks (true) or none does (false). */
  blocked: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.number().int().positive().optional(),
});

export type ListFilters = z.output<typeof ListIssuesInput>;

function dueCondition(due: DueFilter, today: string): SQL | undefined {
  switch (due) {
    case 'overdue':
      return and(isNull(issues.closedAt), lt(issues.dueDate, today));
    case 'soon':
      return and(
        isNull(issues.closedAt),
        gte(issues.dueDate, today),
        lte(issues.dueDate, addDays(today, DUE_SOON_DAYS)),
      );
    case 'set':
      return isNotNull(issues.dueDate);
    case 'none':
      return isNull(issues.dueDate);
    default: {
      const _exhaustive: never = due;
      throw new Error(`Unhandled due filter ${_exhaustive}`);
    }
  }
}

function cycleCondition(
  db: Executor,
  projectId: ProjectId | null,
  ref: CycleRefInput,
  today: string,
): SQL | undefined {
  const match =
    ref === 'current'
      ? and(lte(cycles.startDate, today), gte(cycles.endDate, today))
      : typeof ref === 'number'
        ? eq(cycles.number, ref)
        : sql`${cycles.id}::text = ${ref}`;
  const named = db
    .select({ id: cycles.id })
    .from(cycles)
    .where(and(projectId ? eq(cycles.projectId, projectId) : undefined, match));
  return inArray(issues.cycleId, named);
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The filters as conditions, within one project or, with null, across projects. `statuses` are
 * the project's, to resolve status names; a filter by status needs them.
 */
export function listConditions(
  db: Executor,
  projectId: ProjectId | null,
  f: Omit<Partial<ListFilters>, 'cursor'>,
  statuses: readonly ProjectStatus[] = [],
): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [projectId ? eq(issues.projectId, projectId) : undefined];
  if (f.status) {
    conditions.push(
      inArray(
        issues.statusId,
        f.status.map((ref) => findStatus(statuses, ref).id),
      ),
    );
  }
  if (f.category) {
    const inCategory = db
      .select({ id: projectStatuses.id })
      .from(projectStatuses)
      .where(inArray(projectStatuses.category, f.category));
    conditions.push(inArray(issues.statusId, inCategory));
  }
  if (f.state === 'closed') conditions.push(isNotNull(issues.closedAt));
  if (f.state === 'open') conditions.push(isNull(issues.closedAt));
  if (f.priority) conditions.push(inArray(issues.priority, f.priority));
  if (f.type) conditions.push(inArray(issues.type, f.type));
  if (f.assigneeId === null) conditions.push(isNull(issues.assigneeId));
  if (f.assigneeId) conditions.push(eq(issues.assigneeId, f.assigneeId));
  if (f.q) {
    const pattern = `%${escapeLike(f.q)}%`;
    conditions.push(or(ilike(issues.title, pattern), ilike(issues.body, pattern)));
  }
  if (f.milestone === null) conditions.push(isNull(issues.milestoneId));
  if (f.milestone) {
    const ref = f.milestone;
    const named = db
      .select({ id: milestones.id })
      .from(milestones)
      .where(
        and(
          projectId ? eq(milestones.projectId, projectId) : undefined,
          or(eq(milestones.title, ref), sql`${milestones.id}::text = ${ref}`),
        ),
      );
    conditions.push(inArray(issues.milestoneId, named));
  }
  const today = f.today ?? new Date().toISOString().slice(0, 10);
  if (f.cycle === null) conditions.push(isNull(issues.cycleId));
  if (f.cycle) conditions.push(cycleCondition(db, projectId, f.cycle, today));
  if (f.due) conditions.push(dueCondition(f.due, today));
  if (f.hasParent !== undefined) {
    conditions.push(f.hasParent ? isNotNull(issues.parentId) : isNull(issues.parentId));
  }
  if (f.epic !== undefined) {
    const epic = sql`exists (select 1 from ${issues} sub where sub.parent_id = "issues"."id")`;
    conditions.push(f.epic ? epic : sql`not ${epic}`);
  }
  if (f.blocked !== undefined) {
    const blocked = sql`exists (select 1 from ${issueRelations} r join ${issues} b on b.id = r.from_issue_id where r.to_issue_id = "issues"."id" and r.kind = 'blocks' and b.closed_at is null)`;
    conditions.push(f.blocked ? blocked : sql`not ${blocked}`);
  }
  for (const name of new Set([...(f.label ? [f.label] : []), ...(f.labels ?? [])])) {
    const labelled = db
      .select({ issueId: issueLabels.issueId })
      .from(issueLabels)
      .innerJoin(labels, eq(labels.id, issueLabels.labelId))
      .where(and(projectId ? eq(labels.projectId, projectId) : undefined, eq(labels.name, name)));
    conditions.push(inArray(issues.id, labelled));
  }
  return conditions;
}

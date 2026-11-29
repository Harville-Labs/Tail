import {
  IssuePriority,
  IssueType,
  type ProjectId,
  type ProjectStatus,
  StatusCategory,
  SyncState,
  UserId,
} from '@tail/domain';
import { and, eq, ilike, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import { issueLabels, issues, labels, projectStatuses } from '../db/schema/index.ts';
import { findStatus, StatusInput } from './statuses.ts';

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
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.number().int().positive().optional(),
});

export type ListFilters = z.output<typeof ListIssuesInput>;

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

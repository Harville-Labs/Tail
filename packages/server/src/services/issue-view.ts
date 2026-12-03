import {
  type ExternalAuthor,
  formatIssueKey,
  type IntakeMetaEntry,
  type IssueId,
  type IssuePriority,
  type IssueType,
  type ProjectId,
  type Source,
  type StatusRef,
  type UserId,
} from '@tail/domain';
import { and, asc, count, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Executor } from '../db/client.ts';
import {
  cycles,
  issueLabels,
  issueRelations,
  issues,
  labels,
  milestones,
  projectStatuses,
  projects,
  user,
} from '../db/schema/index.ts';
import type { CycleRef } from './cycles.ts';
import type { LabelRef } from './labels.ts';
import type { MilestoneRef } from './milestones.ts';

export type UserRef = { id: UserId; name: string };

/** An issue's status, with the color the UI draws it in. */
export type IssueStatusView = StatusRef & { color: string };

export type IssueView = {
  id: IssueId;
  projectId: ProjectId;
  key: string;
  number: number;
  title: string;
  body: string;
  status: IssueStatusView;
  priority: IssuePriority;
  type: IssueType;
  assignee: UserRef | null;
  reporter: UserRef | null;
  reporterEmail: string | null;
  /** The `meta` a feedback form sent with the submission, in the order it sent it. */
  intakeMeta: IntakeMetaEntry[] | null;
  /** Who opened it on GitHub or GitLab, for an imported issue. */
  externalAuthor: ExternalAuthor | null;
  source: Source;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
  labels: LabelRef[];
  milestone: MilestoneRef | null;
  /** A calendar date, like `2026-12-01`. */
  dueDate: string | null;
  /** Points. */
  estimate: number | null;
  /** The parent issue, always in the same project. */
  parent: IssueLink | null;
  /** How many direct sub-issues it has, and how many of them are closed. */
  subIssues: { closed: number; total: number };
  /** Whether an open issue blocks it, in any project. */
  blocked: boolean;
  cycle: CycleRef | null;
};

/** Another issue, as an issue names it: enough to link to it. */
export type IssueLink = { id: IssueId; key: string; title: string };

const assignee = alias(user, 'assignee');
const reporter = alias(user, 'reporter');
const parentIssue = alias(issues, 'parent_issue');
const blocker = alias(issues, 'blocker');

function ref(id: UserId | null, name: string | null): UserRef | null {
  return id && name !== null ? { id, name } : null;
}

export async function loadIssueViews(
  db: Executor,
  options: {
    where: SQL | undefined;
    limit?: number;
    offset?: number;
    showReporterEmail: boolean;
    orderBy?: SQL[];
  },
): Promise<IssueView[]> {
  const query = db
    .select({
      issue: issues,
      projectKey: projects.key,
      status: {
        id: projectStatuses.id,
        name: projectStatuses.name,
        category: projectStatuses.category,
        color: projectStatuses.color,
      },
      assigneeName: assignee.name,
      reporterName: reporter.name,
      milestone: {
        id: milestones.id,
        title: milestones.title,
        state: milestones.state,
        dueDate: milestones.dueDate,
      },
      parent: { id: parentIssue.id, number: parentIssue.number, title: parentIssue.title },
      cycle: {
        id: cycles.id,
        number: cycles.number,
        name: cycles.name,
        startDate: cycles.startDate,
        endDate: cycles.endDate,
      },
    })
    .from(issues)
    .innerJoin(projects, eq(projects.id, issues.projectId))
    .innerJoin(projectStatuses, eq(projectStatuses.id, issues.statusId))
    .leftJoin(assignee, eq(assignee.id, issues.assigneeId))
    .leftJoin(reporter, eq(reporter.id, issues.reporterId))
    .leftJoin(milestones, eq(milestones.id, issues.milestoneId))
    .leftJoin(parentIssue, eq(parentIssue.id, issues.parentId))
    .leftJoin(cycles, eq(cycles.id, issues.cycleId))
    .where(options.where)
    .orderBy(...(options.orderBy ?? [desc(issues.number)]))
    .offset(options.offset ?? 0);
  const rows = options.limit === undefined ? await query : await query.limit(options.limit);
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.issue.id);

  const labelRows = await db
    .select({
      issueId: issueLabels.issueId,
      id: labels.id,
      name: labels.name,
      color: labels.color,
    })
    .from(issueLabels)
    .innerJoin(labels, eq(labels.id, issueLabels.labelId))
    .where(inArray(issueLabels.issueId, ids))
    .orderBy(asc(labels.name));
  const labelsByIssue = Map.groupBy(labelRows, (row) => row.issueId);

  const childRows = await db
    .select({
      parentId: issues.parentId,
      total: count(),
      closed: sql<number>`count(*) filter (where ${issues.closedAt} is not null)`.mapWith(Number),
    })
    .from(issues)
    .where(inArray(issues.parentId, ids))
    .groupBy(issues.parentId);
  const childrenOf = new Map(childRows.map((row) => [row.parentId, row]));

  const blockedRows = await db
    .selectDistinct({ issueId: issueRelations.toIssueId })
    .from(issueRelations)
    .innerJoin(blocker, eq(blocker.id, issueRelations.fromIssueId))
    .where(
      and(
        inArray(issueRelations.toIssueId, ids),
        eq(issueRelations.kind, 'blocks'),
        isNull(blocker.closedAt),
      ),
    );
  const blocked = new Set(blockedRows.map((row) => row.issueId));

  return rows.map(
    ({ issue, projectKey, status, assigneeName, reporterName, milestone, parent, cycle }) => ({
      id: issue.id,
      projectId: issue.projectId,
      key: formatIssueKey({ projectKey, number: issue.number }),
      number: issue.number,
      title: issue.title,
      body: issue.body,
      status,
      priority: issue.priority,
      type: issue.type,
      assignee: ref(issue.assigneeId, assigneeName),
      reporter: ref(issue.reporterId, reporterName),
      reporterEmail: options.showReporterEmail ? issue.reporterEmail : null,
      intakeMeta: issue.intakeMeta,
      externalAuthor: issue.externalAuthor,
      source: issue.source,
      version: issue.version,
      createdAt: issue.createdAt,
      updatedAt: issue.updatedAt,
      closedAt: issue.closedAt,
      labels: (labelsByIssue.get(issue.id) ?? []).map(({ id, name, color }) => ({
        id,
        name,
        color,
      })),
      milestone: milestone?.id ? milestone : null,
      dueDate: issue.dueDate,
      estimate: issue.estimate,
      parent:
        parent?.id && parent.number !== null && parent.title !== null
          ? {
              id: parent.id,
              key: formatIssueKey({ projectKey, number: parent.number }),
              title: parent.title,
            }
          : null,
      subIssues: {
        closed: childrenOf.get(issue.id)?.closed ?? 0,
        total: childrenOf.get(issue.id)?.total ?? 0,
      },
      blocked: blocked.has(issue.id),
      cycle: cycle?.id ? cycle : null,
    }),
  );
}

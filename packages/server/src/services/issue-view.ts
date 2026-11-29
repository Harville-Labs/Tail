import {
  type ExternalAuthor,
  formatIssueKey,
  type IssueId,
  type IssuePriority,
  type IssueType,
  type ProjectId,
  type Source,
  type StatusRef,
  type UserId,
} from '@tail/domain';
import { asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Executor } from '../db/client.ts';
import {
  issueLabels,
  issues,
  labels,
  milestones,
  projectStatuses,
  projects,
  user,
} from '../db/schema/index.ts';
import type { LabelView } from './labels.ts';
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
  /** Who opened it on GitHub or GitLab, for an imported issue. */
  externalAuthor: ExternalAuthor | null;
  source: Source;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
  labels: LabelView[];
  milestone: MilestoneRef | null;
  /** A calendar date, like `2026-12-01`. */
  dueDate: string | null;
  /** Points. */
  estimate: number | null;
};

const assignee = alias(user, 'assignee');
const reporter = alias(user, 'reporter');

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
    })
    .from(issues)
    .innerJoin(projects, eq(projects.id, issues.projectId))
    .innerJoin(projectStatuses, eq(projectStatuses.id, issues.statusId))
    .leftJoin(assignee, eq(assignee.id, issues.assigneeId))
    .leftJoin(reporter, eq(reporter.id, issues.reporterId))
    .leftJoin(milestones, eq(milestones.id, issues.milestoneId))
    .where(options.where)
    .orderBy(...(options.orderBy ?? [desc(issues.number)]))
    .offset(options.offset ?? 0);
  const rows = options.limit === undefined ? await query : await query.limit(options.limit);
  if (rows.length === 0) return [];

  const labelRows = await db
    .select({
      issueId: issueLabels.issueId,
      id: labels.id,
      name: labels.name,
      color: labels.color,
    })
    .from(issueLabels)
    .innerJoin(labels, eq(labels.id, issueLabels.labelId))
    .where(
      inArray(
        issueLabels.issueId,
        rows.map((row) => row.issue.id),
      ),
    )
    .orderBy(asc(labels.name));
  const labelsByIssue = Map.groupBy(labelRows, (row) => row.issueId);

  return rows.map(({ issue, projectKey, status, assigneeName, reporterName, milestone }) => ({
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
    externalAuthor: issue.externalAuthor,
    source: issue.source,
    version: issue.version,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    closedAt: issue.closedAt,
    labels: (labelsByIssue.get(issue.id) ?? []).map(({ id, name, color }) => ({ id, name, color })),
    milestone: milestone?.id ? milestone : null,
    dueDate: issue.dueDate,
    estimate: issue.estimate,
  }));
}

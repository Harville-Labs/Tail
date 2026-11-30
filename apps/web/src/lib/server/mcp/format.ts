import {
  CATEGORY_LABELS,
  cycleLabel,
  formatPoints,
  type ProjectStatus,
  RELATION_SIDE_LABELS,
  RELATION_SIDES,
} from '@tail/domain';
import type {
  CommentView,
  CycleView,
  ExternalLinkView,
  IssueRelationsView,
  IssueRepositoryView,
  IssueView,
  LabelView,
  MilestoneView,
  ProjectView,
  TemplateView,
} from '@tail/server';

export type ToolOutput = { text: string; data: Record<string, unknown> };

export function issueSummary(issue: IssueView) {
  return {
    key: issue.key,
    title: issue.title,
    status: issue.status.name,
    priority: issue.priority,
    type: issue.type,
    assignee: issue.assignee?.name ?? null,
    labels: issue.labels.map((label) => label.name),
    milestone: issue.milestone?.title ?? null,
    cycle: issue.cycle?.number ?? null,
    dueDate: issue.dueDate,
    estimate: issue.estimate,
    parent: issue.parent?.key ?? null,
    subIssues: issue.subIssues,
    blocked: issue.blocked,
    version: issue.version,
    updatedAt: issue.updatedAt.toISOString(),
  };
}

export function issueLine(issue: IssueView): string {
  const tags = [issue.status.name, issue.priority === 'none' ? null : issue.priority, issue.type];
  const extras = [
    issue.assignee ? `assignee: ${issue.assignee.name}` : null,
    issue.labels.length > 0 ? `labels: ${issue.labels.map((l) => l.name).join(', ')}` : null,
    issue.milestone ? `milestone: ${issue.milestone.title}` : null,
    issue.cycle ? `cycle: ${issue.cycle.number}` : null,
    issue.dueDate ? `due: ${issue.dueDate}` : null,
    issue.estimate !== null ? `estimate: ${formatPoints(issue.estimate)}` : null,
  ].filter(Boolean);
  const suffix = extras.length > 0 ? ` (${extras.join('; ')})` : '';
  return `${issue.key} [${tags.filter(Boolean).join(', ')}] ${issue.title}${suffix}`;
}

export function projectsOutput(projects: ProjectView[]): ToolOutput {
  const text =
    projects.length === 0
      ? 'You are not a member of any project.'
      : projects.map((p) => `${p.key}: ${p.name} (your role: ${p.role ?? 'none'})`).join('\n');
  return {
    text,
    data: {
      projects: projects.map((p) => ({
        key: p.key,
        name: p.name,
        description: p.description,
        role: p.role,
      })),
    },
  };
}

export function issuesOutput(
  projectKey: string,
  issues: IssueView[],
  nextCursor: number | null,
): ToolOutput {
  const lines = issues.length === 0 ? ['No issues match.'] : issues.map(issueLine);
  if (nextCursor !== null)
    lines.push(`More issues match. Pass cursor ${nextCursor} for the next page.`);
  return {
    text: `${projectKey}:\n${lines.join('\n')}`,
    data: { issues: issues.map(issueSummary), nextCursor },
  };
}

const KIND_NAMES: Record<string, string> = {
  pull_request: 'Pull request',
  merge_request: 'Merge request',
};

function linkLine(link: ExternalLinkView): string {
  const kind = KIND_NAMES[link.kind];
  if (!kind) {
    const also = link.externalAssignees.map((login) => `@${login}`).join(', ');
    const assigned = also ? `; also assigned there to ${also}` : '';
    return `Synced with ${link.provider} ${link.repo}: ${link.externalUrl}${assigned}`;
  }
  const closes = link.closesIssue ? ', closes this issue' : '';
  return `${kind} ${link.repo}#${link.externalNumber} (${link.state}${closes}): ${link.title} ${link.externalUrl}`;
}

function repositoryText(r: IssueRepositoryView): string {
  return `${r.repo} (${r.state === 'available' ? 'not opened there' : r.state})`;
}

const keys = (issues: readonly { key: string }[]) => issues.map((i) => i.key);

function progressText({ closed, total, points }: IssueRelationsView['progress']): string {
  const estimate = points ? `, ${points.closed} of ${formatPoints(points.total)}` : '';
  return `${closed} of ${total} closed${estimate}`;
}

function relationLines(issue: IssueView, relations: IssueRelationsView): string[] {
  const lines = [
    issue.parent ? `Parent: ${issue.parent.key} ${issue.parent.title}` : null,
    relations.subIssues.length > 0
      ? `Sub-issues (${progressText(relations.progress)}): ${relations.subIssues.map((i) => `${i.key} [${i.status.name}]`).join(', ')}`
      : null,
    ...RELATION_SIDES.map((side) =>
      relations.relations[side].length > 0
        ? `${RELATION_SIDE_LABELS[side]}: ${keys(relations.relations[side]).join(', ')}`
        : null,
    ),
    relations.hidden > 0 ? `Related issues you can't read: ${relations.hidden}` : null,
  ];
  return lines.filter((line): line is string => line !== null);
}

function relationData(relations: IssueRelationsView) {
  return {
    subIssues: keys(relations.subIssues),
    progress: relations.progress,
    ...Object.fromEntries(RELATION_SIDES.map((side) => [side, keys(relations.relations[side])])),
    hiddenRelated: relations.hidden,
  };
}

/** An issue's parent, sub-issues, and relations, after a change to them. */
export function relationsOutput(issue: IssueView, relations: IssueRelationsView): ToolOutput {
  const lines = relationLines(issue, relations);
  return {
    text: lines.length > 0 ? lines.join('\n') : `${issue.key} has no parent and no relations.`,
    data: { key: issue.key, parent: issue.parent?.key ?? null, ...relationData(relations) },
  };
}

export function issueOutput(
  issue: IssueView,
  comments: CommentView[] = [],
  links: ExternalLinkView[] = [],
  relations?: IssueRelationsView,
  repositories: IssueRepositoryView[] = [],
): ToolOutput {
  const header = [
    `${issue.key}: ${issue.title}`,
    `Status: ${issue.status.name} · Priority: ${issue.priority} · Type: ${issue.type} · Version: ${issue.version}`,
    `Assignee: ${issue.assignee?.name ?? 'none'} · Reporter: ${issue.reporter?.name ?? issue.reporterEmail ?? 'unknown'}`,
    `Labels: ${issue.labels.map((l) => l.name).join(', ') || 'none'}`,
    `Milestone: ${issue.milestone?.title ?? 'none'} · Due: ${issue.dueDate ?? 'none'} · Estimate: ${issue.estimate === null ? 'none' : formatPoints(issue.estimate)}`,
    ...(issue.cycle ? [`Cycle: ${cycleLabel(issue.cycle)}`] : []),
    ...links.map(linkLine),
    ...(repositories.length > 0
      ? [`Repositories: ${repositories.map(repositoryText).join(', ')}`]
      : []),
    ...(relations ? relationLines(issue, relations) : []),
  ];
  const body = issue.body.trim() === '' ? '(no description)' : issue.body;
  const thread = comments.map(
    (c, i) =>
      `--- #${i + 1} ${c.author?.name ?? c.externalAuthor ?? 'Someone'}, ${c.createdAt.toISOString()}\n${c.body}`,
  );
  const text = [
    header.join('\n'),
    body,
    ...(comments.length > 0 ? [`Comments (${comments.length}):\n${thread.join('\n')}`] : []),
  ].join('\n\n');
  return {
    text,
    data: {
      issue: {
        ...issueSummary(issue),
        body: issue.body,
        reporter: issue.reporter?.name ?? null,
        reporterEmail: issue.reporterEmail,
        source: issue.source,
        createdAt: issue.createdAt.toISOString(),
        closedAt: issue.closedAt?.toISOString() ?? null,
        comments: comments.map((c, i) => ({
          number: i + 1,
          author: c.author?.name ?? c.externalAuthor,
          body: c.body,
          source: c.source,
          createdAt: c.createdAt.toISOString(),
        })),
        externalLinks: links,
        repositories: repositories.map(({ repo, provider, state, externalUrl }) => ({
          repo,
          provider,
          state,
          externalUrl,
        })),
        ...(relations && relationData(relations)),
      },
    },
  };
}

export function commentOutput(
  issueKey: string,
  comment: CommentView,
  text = `Commented on ${issueKey}.`,
): ToolOutput {
  return {
    text,
    data: {
      issueKey,
      comment: {
        author: comment.author?.name ?? null,
        body: comment.body,
        createdAt: comment.createdAt.toISOString(),
      },
    },
  };
}

export function statusesOutput(projectKey: string, statuses: ProjectStatus[]): ToolOutput {
  const line = (s: ProjectStatus) => `${s.name} (${CATEGORY_LABELS[s.category].toLowerCase()})`;
  return {
    text: `${projectKey} statuses, in board order: ${statuses.map(line).join(', ')}`,
    data: { statuses: statuses.map(({ name, category, color }) => ({ name, category, color })) },
  };
}

export function labelsOutput(projectKey: string, labels: LabelView[]): ToolOutput {
  return {
    text:
      labels.length === 0
        ? `${projectKey} has no labels.`
        : `${projectKey} labels: ${labels.map((l) => l.name).join(', ')}`,
    data: {
      labels: labels.map(({ name, color, description }) => ({ name, color, description })),
    },
  };
}

function milestoneLine(m: MilestoneView): string {
  const { progress } = m;
  const points = progress.points
    ? `, ${formatPoints(progress.points.closed)} of ${formatPoints(progress.points.total)}`
    : '';
  const due = m.dueDate ? `due ${m.dueDate}` : 'no due date';
  return `${m.title} [${m.state}, ${due}] ${progress.closed} of ${progress.total} issues closed${points}`;
}

export function milestonesOutput(projectKey: string, milestones: MilestoneView[]): ToolOutput {
  return {
    text:
      milestones.length === 0
        ? `${projectKey} has no milestones.`
        : `${projectKey} milestones, open first:\n${milestones.map(milestoneLine).join('\n')}`,
    data: {
      milestones: milestones.map(({ title, description, dueDate, state, progress }) => ({
        title,
        description,
        dueDate,
        state,
        progress,
      })),
    },
  };
}

function templateLine(t: TemplateView, labels: readonly string[], status: string | null): string {
  const defaults = [
    t.titlePrefix && `title prefix "${t.titlePrefix}"`,
    t.type && `type ${t.type}`,
    t.priority && `priority ${t.priority}`,
    labels.length > 0 && `labels ${labels.join(', ')}`,
    status && `status ${status}`,
  ].filter(Boolean);
  const about = t.description ? `: ${t.description}` : '';
  return `${t.name}${about}${defaults.length > 0 ? ` (${defaults.join('; ')})` : ''}`;
}

export function templatesOutput(
  projectKey: string,
  templates: TemplateView[],
  labels: LabelView[],
  statuses: ProjectStatus[],
): ToolOutput {
  const labelName = new Map(labels.map((l) => [l.id, l.name]));
  const statusName = new Map(statuses.map((s) => [s.id, s.name]));
  const rows = templates.map((t) => ({
    template: t,
    labels: t.labelIds.flatMap((id) => labelName.get(id) ?? []),
    status: t.statusId ? (statusName.get(t.statusId) ?? null) : null,
  }));
  return {
    text:
      templates.length === 0
        ? `${projectKey} has no issue templates.`
        : `${projectKey} issue templates:\n${rows.map((r) => templateLine(r.template, r.labels, r.status)).join('\n')}`,
    data: {
      templates: rows.map(({ template: t, labels, status }) => ({
        name: t.name,
        description: t.description,
        titlePrefix: t.titlePrefix,
        body: t.body,
        type: t.type,
        priority: t.priority,
        labels,
        status,
      })),
    },
  };
}

function cycleLine(c: CycleView): string {
  const { progress } = c;
  const points = progress.points
    ? `, ${formatPoints(progress.points.closed)} of ${formatPoints(progress.points.total)}`
    : '';
  const when =
    c.state === 'current' ? `${c.daysLeft} ${c.daysLeft === 1 ? 'day' : 'days'} left` : c.state;
  const carried = c.stats ? `; carried over ${c.stats.carriedOver.issues}` : '';
  return `${cycleLabel(c)} [${c.startDate} to ${c.endDate}, ${when}] ${progress.closed} of ${progress.total} issues closed${points}${carried}`;
}

export function cyclesOutput(projectKey: string, cycles: CycleView[]): ToolOutput {
  return {
    text:
      cycles.length === 0
        ? `${projectKey} has no cycles. A maintainer turns them on in Settings → Cycles.`
        : `${projectKey} cycles, oldest first:\n${cycles.map(cycleLine).join('\n')}`,
    data: {
      cycles: cycles.map(
        ({ number, name, startDate, endDate, state, daysLeft, progress, stats }) => ({
          number,
          name,
          startDate,
          endDate,
          state,
          daysLeft,
          progress,
          stats,
        }),
      ),
    },
  };
}

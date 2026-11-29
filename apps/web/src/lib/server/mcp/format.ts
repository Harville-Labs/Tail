import { CATEGORY_LABELS, type ProjectStatus } from '@tail/domain';
import type {
  CommentView,
  ExternalLinkView,
  IssueView,
  LabelView,
  ProjectView,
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
    version: issue.version,
    updatedAt: issue.updatedAt.toISOString(),
  };
}

export function issueLine(issue: IssueView): string {
  const tags = [issue.status.name, issue.priority === 'none' ? null : issue.priority, issue.type];
  const extras = [
    issue.assignee ? `assignee: ${issue.assignee.name}` : null,
    issue.labels.length > 0 ? `labels: ${issue.labels.map((l) => l.name).join(', ')}` : null,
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
  if (!kind) return `Synced with ${link.provider} ${link.repo}: ${link.externalUrl}`;
  const closes = link.closesIssue ? ', closes this issue' : '';
  return `${kind} ${link.repo}#${link.externalNumber} (${link.state}${closes}): ${link.title} ${link.externalUrl}`;
}

export function issueOutput(
  issue: IssueView,
  comments: CommentView[] = [],
  links: ExternalLinkView[] = [],
): ToolOutput {
  const header = [
    `${issue.key}: ${issue.title}`,
    `Status: ${issue.status.name} · Priority: ${issue.priority} · Type: ${issue.type} · Version: ${issue.version}`,
    `Assignee: ${issue.assignee?.name ?? 'none'} · Reporter: ${issue.reporter?.name ?? issue.reporterEmail ?? 'unknown'}`,
    `Labels: ${issue.labels.map((l) => l.name).join(', ') || 'none'}`,
    ...links.map(linkLine),
  ];
  const body = issue.body.trim() === '' ? '(no description)' : issue.body;
  const thread = comments.map(
    (c) =>
      `--- ${c.author?.name ?? c.externalAuthor ?? 'Someone'}, ${c.createdAt.toISOString()}\n${c.body}`,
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
        comments: comments.map((c) => ({
          author: c.author?.name ?? c.externalAuthor,
          body: c.body,
          source: c.source,
          createdAt: c.createdAt.toISOString(),
        })),
        externalLinks: links,
      },
    },
  };
}

export function commentOutput(issueKey: string, comment: CommentView): ToolOutput {
  return {
    text: `Commented on ${issueKey}.`,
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
    data: { labels: labels.map(({ name, color }) => ({ name, color })) },
  };
}

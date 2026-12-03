import {
  type IntakeMetaEntry,
  type IntakeMetaValue,
  type IssueType,
  type Source,
  TYPE_LABELS,
} from './issue.ts';
import { formatDueDate } from './planning.ts';
import type { StatusRef } from './status.ts';

export type NotificationIssue = {
  key: string;
  title: string;
  status: StatusRef;
  type: IssueType;
  source: Source;
  milestone: { title: string } | null;
  dueDate: string | null;
  intakeMeta: readonly IntakeMetaEntry[] | null;
};

/** A linked external record: an issue, or a pull or merge request, with its state if it has one. */
export type NotificationLink = {
  provider: 'github' | 'gitlab';
  kind: string;
  state: string | null;
  repo: string;
  externalNumber: number | null;
  externalUrl: string;
};

export type NotificationInput = {
  issue: NotificationIssue;
  project: { key: string; name: string };
  issueUrl: string;
  links: readonly NotificationLink[];
};

/**
 * A chat message about an issue, before any provider's formatting. Text is unescaped; each
 * notifier escapes it for its own markup.
 */
export type NotificationMessage = {
  heading: string;
  key: string;
  title: string;
  url: string;
  fields: { label: string; value: string }[];
  links: { label: string; url: string }[];
  fallback: string;
};

const SOURCE_LABELS: Record<Source, string> = {
  web: 'in Tail',
  api: 'via the API',
  mcp: 'via MCP',
  slack: 'via Slack',
  discord: 'via Discord',
  intake: 'via feedback form',
  github: 'from GitHub',
  gitlab: 'from GitLab',
};

/** GitHub and GitLab by name, as people read them. */
export const PROVIDER_LABELS: Record<NotificationLink['provider'], string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
};

const KIND_LABELS: Record<string, string> = {
  pull_request: 'pull request',
  merge_request: 'merge request',
};

function linkLabel(link: NotificationLink): string {
  const ref = link.externalNumber === null ? link.repo : `${link.repo}#${link.externalNumber}`;
  const kind = KIND_LABELS[link.kind];
  const state = link.state ? ` (${link.state})` : '';
  return `${PROVIDER_LABELS[link.provider]}${kind ? ` ${kind}` : ''} ${ref}${state}`;
}

/** The issue fields `renderNotification` shows; a change to one must edit the posted message. */
export const NOTIFIED_ISSUE_FIELDS = ['title', 'status', 'type', 'milestone', 'dueDate'] as const;

/** Slack shows at most ten fields per message; the base fields take up to five of them. */
const META_FIELDS_SHOWN = 4;
const META_VALUE_CHARS = 100;

/** `recentPages` reads as "Recent pages", and `page` as "Page". */
export function metaLabel(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function metaText(value: IntakeMetaValue): string {
  const text = value === null ? 'none' : String(value).trim();
  return text.length > META_VALUE_CHARS ? `${text.slice(0, META_VALUE_CHARS - 1)}…` : text;
}

/** Discord refuses a whole message when any field's name or value is blank, so those are skipped. */
function metaFields(meta: readonly IntakeMetaEntry[] | null): { label: string; value: string }[] {
  return (meta ?? [])
    .map(({ name, value }) => ({ label: metaLabel(name), value: metaText(value) }))
    .filter((field) => field.label !== '' && field.value !== '')
    .slice(0, META_FIELDS_SHOWN);
}

/** Renders the one message a channel shows for an issue, from the issue's current state. */
export function renderNotification(input: NotificationInput): NotificationMessage {
  const { issue, project } = input;
  const noun = issue.source === 'intake' ? 'feedback' : 'issue';
  const heading = `New ${noun} in ${project.name}`;
  return {
    heading,
    key: issue.key,
    title: issue.title,
    url: input.issueUrl,
    fields: [
      { label: 'Status', value: issue.status.name },
      { label: 'Type', value: TYPE_LABELS[issue.type] },
      { label: 'Reported', value: SOURCE_LABELS[issue.source] },
      ...(issue.milestone ? [{ label: 'Milestone', value: issue.milestone.title }] : []),
      ...(issue.dueDate ? [{ label: 'Due', value: formatDueDate(issue.dueDate) }] : []),
      ...metaFields(issue.intakeMeta),
    ],
    links: input.links.map((link) => ({ label: linkLabel(link), url: link.externalUrl })),
    fallback: `${heading}: ${issue.key} ${issue.title}`,
  };
}

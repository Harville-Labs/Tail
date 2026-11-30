import {
  ISSUE_TYPES,
  type IssueType,
  type MilestoneFields,
  normalizeLabels,
  normalizeLogins,
  readDescription,
} from '@tail/domain';
import { z } from 'zod';
import { parse } from './github-client.ts';
import { IssueRelationFields, parentOf } from './github-relations.ts';
import {
  type ExternalIssue,
  type ExternalMilestone,
  externalAuthor,
  type ProviderCloseReason,
} from './types.ts';

const Label = z.union([z.string(), z.object({ name: z.string() })]);

export const Issue = IssueRelationFields.extend({
  number: z.number().int(),
  html_url: z.string(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(['open', 'closed']),
  state_reason: z.string().nullish(),
  labels: z.array(Label),
  milestone: z.object({ number: z.number().int(), title: z.string() }).nullish(),
  user: z.object({ login: z.string(), html_url: z.string() }).nullish(),
  updated_at: z.string(),
  pull_request: z.unknown().optional(),
  assignees: z.array(z.object({ login: z.string() })).nullish(),
  type: z.object({ name: z.string() }).nullish(),
});

/**
 * The issue's type as a Tail type, or null for none or one Tail doesn't have. GitHub Enterprise
 * Server versions without issue types leave the field out, so it isn't carried there.
 */
function typeOf(issue: z.infer<typeof Issue>): IssueType | null | undefined {
  if (issue.type === undefined) return undefined;
  const name = issue.type?.name.toLowerCase();
  return ISSUE_TYPES.find((type) => type === name) ?? null;
}

const Milestone = z.object({
  number: z.number().int(),
  html_url: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  state: z.enum(['open', 'closed']),
  due_on: z.string().nullish(),
  updated_at: z.string(),
});

export function toMilestone(data: unknown): ExternalMilestone {
  const milestone = parse(Milestone, data);
  return {
    externalId: String(milestone.number),
    url: milestone.html_url,
    fields: {
      title: milestone.title,
      description: milestone.description ?? '',
      dueDate: milestone.due_on ? milestone.due_on.slice(0, 10) : null,
      state: milestone.state,
    },
    updatedAt: new Date(milestone.updated_at),
  };
}

/**
 * The milestone fields as GitHub's create and update bodies. GitHub stores a due date as a
 * timestamp, so Tail writes noon UTC, which stays on the same date in any time zone GitHub
 * shifts it to, and reads back the date part. Null clears it; Octokit's types only allow a string.
 */
export function milestoneBody(patch: Partial<MilestoneFields>): {
  title?: string;
  description?: string;
  state?: 'open' | 'closed';
  due_on?: string;
} {
  return {
    ...(patch.title !== undefined && { title: patch.title }),
    ...(patch.description !== undefined && { description: patch.description }),
    ...(patch.state !== undefined && { state: patch.state }),
    ...(patch.dueDate !== undefined && {
      due_on: (patch.dueDate === null ? null : `${patch.dueDate}T12:00:00Z`) as string,
    }),
  };
}

const PROVIDER_REASONS: ReadonlySet<string> = new Set(['completed', 'not_planned', 'duplicate']);

/** GitHub's `state_reason` of a closed issue; `reopened` and null on an open one are no reason. */
function stateReasonOf(issue: z.infer<typeof Issue>): ProviderCloseReason | null {
  if (issue.state !== 'closed') return null;
  const reason = issue.state_reason ?? 'completed';
  return PROVIDER_REASONS.has(reason) ? (reason as ProviderCloseReason) : 'completed';
}

/**
 * Reads an issue. Issues the app itself opened carry no author: Tail wrote them. A close as a
 * duplicate is a close without doing the work, so it reads as `not_planned`.
 */
export function toIssue(data: unknown, bot: string | null): ExternalIssue {
  const issue = parse(Issue, data);
  const { body, tailId, copies } = readDescription(issue.body ?? '');
  const names = issue.labels.map((label) => (typeof label === 'string' ? label : label.name));
  const stateReason = stateReasonOf(issue);
  return {
    externalId: String(issue.number),
    number: issue.number,
    url: issue.html_url,
    fields: {
      title: issue.title,
      body,
      state: issue.state,
      closeReason:
        stateReason === null ? null : stateReason === 'completed' ? 'completed' : 'not_planned',
      labels: normalizeLabels(names),
      milestone: issue.milestone?.title ?? null,
      ...(issue.assignees != null && {
        assignees: normalizeLogins(issue.assignees.map((user) => user.login)),
      }),
      ...(typeOf(issue) !== undefined && { type: typeOf(issue) }),
    },
    milestoneId: issue.milestone ? String(issue.milestone.number) : null,
    stateReason,
    updatedAt: new Date(issue.updated_at),
    tailId,
    copies,
    author:
      issue.user?.login === bot ? null : externalAuthor(issue.user?.login, issue.user?.html_url),
    relations: parentOf(issue),
  };
}

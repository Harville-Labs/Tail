import {
  type MilestoneFields,
  normalizeLabels,
  normalizeLogins,
  readDescription,
  type SyncedFields,
} from '@tail/domain';
import { z } from 'zod';
import {
  type ExternalIssue,
  type ExternalMilestone,
  externalAuthor,
  ProviderError,
} from './types.ts';

export const Issue = z.object({
  iid: z.number().int(),
  web_url: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  state: z.enum(['opened', 'closed']),
  labels: z.array(z.string()),
  confidential: z.boolean().optional(),
  /** Set once the issue was moved to another project; GitLab keeps the old one, closed. */
  moved_to_id: z.number().int().nullish(),
  author: z.object({ username: z.string(), web_url: z.string() }).nullish(),
  assignees: z.array(z.object({ username: z.string() })).nullish(),
  milestone: z.object({ id: z.number().int(), title: z.string() }).nullish(),
  due_date: z.string().nullish(),
  /** Only paid tiers return `weight`; it is absent on GitLab Free. */
  weight: z.number().int().nullable().optional(),
  updated_at: z.string(),
});
type Issue = z.infer<typeof Issue>;

/** Whether Tail syncs the issue: not confidential, and not left behind by a move. */
export const syncable = (issue: Issue) => !issue.confidential && issue.moved_to_id == null;

const Milestone = z.object({
  id: z.number().int(),
  web_url: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  state: z.enum(['active', 'closed']),
  due_date: z.string().nullish(),
  updated_at: z.string(),
});

export function toMilestone(data: unknown): ExternalMilestone {
  const milestone = parse(Milestone, data);
  return {
    externalId: String(milestone.id),
    url: milestone.web_url,
    fields: {
      title: milestone.title,
      description: milestone.description ?? '',
      dueDate: milestone.due_date ?? null,
      state: milestone.state === 'active' ? 'open' : 'closed',
    },
    updatedAt: new Date(milestone.updated_at),
  };
}

export function milestoneBody(patch: Partial<MilestoneFields>): Record<string, unknown> {
  return {
    ...(patch.title !== undefined && { title: patch.title }),
    ...(patch.description !== undefined && { description: patch.description }),
    ...(patch.dueDate !== undefined && { due_date: patch.dueDate }),
    ...(patch.state !== undefined && {
      state_event: patch.state === 'open' ? 'activate' : 'close',
    }),
  };
}

export const milestonePath = (externalId: string) => {
  if (!/^\d+$/.test(externalId)) {
    throw new ProviderError('invalid', `"${externalId}" is not a GitLab milestone id.`);
  }
  return `/milestones/${externalId}`;
};

export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new ProviderError('invalid', `GitLab returned an unexpected response: ${result.error}`);
}

export function toIssue(issue: Issue): ExternalIssue {
  const { body, tailId, copies } = readDescription(issue.description ?? '');
  return {
    externalId: String(issue.iid),
    number: issue.iid,
    url: issue.web_url,
    fields: {
      title: issue.title,
      body,
      state: issue.state === 'opened' ? 'open' : 'closed',
      labels: normalizeLabels(issue.labels),
      milestone: issue.milestone?.title ?? null,
      dueDate: issue.due_date ?? null,
      ...(issue.weight !== undefined && { estimate: issue.weight }),
      ...(issue.assignees != null && {
        assignees: normalizeLogins(issue.assignees.map((user) => user.username)),
      }),
    },
    milestoneId: issue.milestone ? String(issue.milestone.id) : null,
    stateReason: null,
    updatedAt: new Date(issue.updated_at),
    tailId,
    copies,
    author: externalAuthor(issue.author?.username, issue.author?.web_url),
  };
}

export function issueBody(
  patch: Partial<SyncedFields>,
  milestoneId: string | null | undefined,
): Record<string, unknown> {
  return {
    ...(patch.title !== undefined && { title: patch.title }),
    ...(patch.body !== undefined && { description: patch.body }),
    ...(patch.state !== undefined && { state_event: patch.state === 'open' ? 'reopen' : 'close' }),
    ...(patch.labels !== undefined && { labels: patch.labels.join(',') }),
    ...(patch.milestone !== undefined && { milestone_id: milestoneId ? Number(milestoneId) : 0 }),
    ...(patch.dueDate !== undefined && { due_date: patch.dueDate }),
    ...(patch.estimate !== undefined && { weight: patch.estimate }),
  };
}

/**
 * Sends an issue write. GitLab Free has no weight; if GitLab refuses the weight, the write is
 * sent again without it and the result reports no estimate, so sync stops sending it.
 */
export async function writeIssue(
  send: (body: Record<string, unknown>) => Promise<{ data: unknown }>,
  body: Record<string, unknown>,
): Promise<ExternalIssue> {
  try {
    return toIssue(parse(Issue, (await send(body)).data));
  } catch (error) {
    const refusedWeight =
      error instanceof ProviderError && error.kind === 'invalid' && 'weight' in body;
    if (!refusedWeight) throw error;
    const { weight: _weight, ...rest } = body;
    const issue = toIssue(parse(Issue, (await send(rest)).data));
    const { estimate: _estimate, ...fields } = issue.fields;
    return { ...issue, fields };
  }
}

export const iidPath = (externalId: string) => {
  if (!/^\d+$/.test(externalId)) {
    throw new ProviderError('invalid', `"${externalId}" is not a GitLab issue number.`);
  }
  return `/issues/${externalId}`;
};

export const notePath = (issueExternalId: string, externalId: string) => {
  if (!/^\d+$/.test(externalId)) {
    throw new ProviderError('invalid', `"${externalId}" is not a GitLab note id.`);
  }
  return `${iidPath(issueExternalId)}/notes/${externalId}`;
};

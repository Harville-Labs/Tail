import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { WebhookEvent, WebhookRequest } from './types.ts';

export function verifyGitHubSignature(request: WebhookRequest, secret: string): boolean {
  const signature = request.headers.get('x-hub-signature-256') ?? '';
  const expected = `sha256=${createHmac('sha256', secret).update(request.rawBody).digest('hex')}`;
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

const IssueRef = z.object({ number: z.number().int(), pull_request: z.unknown().optional() });
const IssuesPayload = z.object({ issue: IssueRef });
const PullRequestPayload = z.object({
  action: z.string(),
  pull_request: z.object({ number: z.number().int() }),
});
const PULL_REQUEST_ACTIONS = new Set([
  'opened',
  'edited',
  'closed',
  'reopened',
  'ready_for_review',
  'converted_to_draft',
]);

const CommentPayload = z.object({ issue: IssueRef, comment: z.object({ id: z.number().int() }) });

const Repo = z.object({ full_name: z.string() });
/** https://docs.github.com/en/webhooks/webhook-events-and-payloads#sub_issues */
const SubIssuesPayload = z.object({
  action: z.string(),
  repository: Repo,
  sub_issue: z.object({ number: z.number().int() }),
  sub_issue_repo: Repo.optional(),
});
/** https://docs.github.com/en/webhooks/webhook-events-and-payloads#issue_dependencies */
const DependenciesPayload = z.object({
  action: z.string(),
  repository: Repo,
  blocked_issue: z.object({ number: z.number().int() }),
  blocked_issue_repo: Repo.optional(),
});

const sameRepo = (a: { full_name: string }, b: { full_name: string } | undefined) =>
  !b || a.full_name.toLowerCase() === b.full_name.toLowerCase();

/**
 * A relation event names the issue whose synced relation changed: the sub-issue, whose parent
 * Tail syncs, or the blocked issue, whose blockers it syncs. GitHub sends the event to both
 * repositories; only the one that holds that issue pulls it.
 */
function relationEvent(event: string, json: unknown): WebhookEvent {
  if (event === 'sub_issues') {
    const payload = SubIssuesPayload.safeParse(json);
    if (!payload.success)
      return { kind: 'ignored', reason: 'The sub-issue payload is incomplete.' };
    const { action, repository, sub_issue, sub_issue_repo } = payload.data;
    const here = action.startsWith('parent_issue_') || sameRepo(repository, sub_issue_repo);
    return here
      ? { kind: 'issue', externalId: String(sub_issue.number) }
      : { kind: 'ignored', reason: 'The sub-issue is in another repository.' };
  }
  const payload = DependenciesPayload.safeParse(json);
  if (!payload.success) return { kind: 'ignored', reason: 'The dependency payload is incomplete.' };
  const { action, repository, blocked_issue, blocked_issue_repo } = payload.data;
  const here = action.startsWith('blocked_by_') || sameRepo(repository, blocked_issue_repo);
  return here
    ? { kind: 'issue', externalId: String(blocked_issue.number) }
    : { kind: 'ignored', reason: 'The blocked issue is in another repository.' };
}

/** https://docs.github.com/en/webhooks/webhook-events-and-payloads#label and #milestone */
const LabelPayload = z.object({ action: z.string(), label: z.object({ id: z.number().int() }) });
const MilestonePayload = z.object({
  action: z.string(),
  milestone: z.object({ number: z.number().int() }),
});

const EVENTS = new Set([
  'issues',
  'label',
  'milestone',
  'issue_comment',
  'pull_request',
  'sub_issues',
  'issue_dependencies',
]);

export function parseGitHubWebhook(request: WebhookRequest): WebhookEvent {
  const event = request.headers.get('x-github-event');
  if (!event || !EVENTS.has(event)) {
    return { kind: 'ignored', reason: `Tail does not sync "${event ?? 'unnamed'}" events.` };
  }
  let json: unknown;
  try {
    json = JSON.parse(request.rawBody);
  } catch {
    return { kind: 'ignored', reason: 'The payload is not JSON.' };
  }
  if (event === 'sub_issues' || event === 'issue_dependencies') return relationEvent(event, json);
  if (event === 'label') {
    return LabelPayload.safeParse(json).success
      ? { kind: 'labels' }
      : { kind: 'ignored', reason: 'The label payload has no label.' };
  }
  if (event === 'milestone') {
    return MilestonePayload.safeParse(json).success
      ? { kind: 'milestones' }
      : { kind: 'ignored', reason: 'The milestone payload has no milestone.' };
  }
  if (event === 'pull_request') {
    const payload = PullRequestPayload.safeParse(json);
    if (!payload.success) {
      return { kind: 'ignored', reason: 'The pull request payload has no pull request.' };
    }
    if (!PULL_REQUEST_ACTIONS.has(payload.data.action)) {
      return { kind: 'ignored', reason: `Pull request "${payload.data.action}" changes no link.` };
    }
    return { kind: 'pull_request', externalId: String(payload.data.pull_request.number) };
  }
  if (event === 'issues') {
    const payload = IssuesPayload.safeParse(json);
    if (!payload.success) return { kind: 'ignored', reason: 'The issues payload has no issue.' };
    return { kind: 'issue', externalId: String(payload.data.issue.number) };
  }
  const payload = CommentPayload.safeParse(json);
  if (!payload.success) return { kind: 'ignored', reason: 'The comment payload is incomplete.' };
  if (payload.data.issue.pull_request !== undefined) {
    return { kind: 'ignored', reason: 'Pull request comments are not synced.' };
  }
  return {
    kind: 'comment',
    issueExternalId: String(payload.data.issue.number),
    externalId: String(payload.data.comment.id),
  };
}

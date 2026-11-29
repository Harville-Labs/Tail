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
const CommentPayload = z.object({ issue: IssueRef, comment: z.object({ id: z.number().int() }) });

export function parseGitHubWebhook(request: WebhookRequest): WebhookEvent {
  const event = request.headers.get('x-github-event');
  if (event !== 'issues' && event !== 'issue_comment') {
    return { kind: 'ignored', reason: `Tail does not sync "${event ?? 'unnamed'}" events.` };
  }
  let json: unknown;
  try {
    json = JSON.parse(request.rawBody);
  } catch {
    return { kind: 'ignored', reason: 'The payload is not JSON.' };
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

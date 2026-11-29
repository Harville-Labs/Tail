import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { WebhookEvent, WebhookRequest } from './types.ts';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Compares digests so the check takes the same time whatever the length of the given token. */
export function verifyGitLabToken(request: WebhookRequest, secret: string): boolean {
  const given = request.headers.get('x-gitlab-token');
  return given !== null && timingSafeEqual(digest(given), digest(secret));
}

const IssuePayload = z.object({
  object_attributes: z.object({ iid: z.number().int(), confidential: z.boolean().optional() }),
});

const MergeRequestPayload = z.object({
  object_attributes: z.object({ iid: z.number().int(), action: z.string().optional() }),
});
const MERGE_REQUEST_ACTIONS = new Set(['open', 'reopen', 'update', 'close', 'merge']);

const NotePayload = z.object({
  event_type: z.string().optional(),
  object_attributes: z.object({
    id: z.number().int(),
    noteable_type: z.string(),
    system: z.boolean().optional(),
    internal: z.boolean().optional(),
  }),
  issue: z.object({ iid: z.number().int(), confidential: z.boolean().optional() }).optional(),
});

/**
 * GitLab 18.2 and later. Its docs show `action` at the top level and list it under
 * `object_attributes`; any milestone event queues the same merge, so neither is read.
 * https://docs.gitlab.com/user/project/integrations/webhook_events/#milestone-events
 */
const MilestonePayload = z.object({
  object_kind: z.literal('milestone'),
  object_attributes: z.object({ id: z.number().int() }),
});

const EVENTS = new Set(['Issue Hook', 'Note Hook', 'Merge Request Hook', 'Milestone Hook']);

export function parseGitLabWebhook(request: WebhookRequest): WebhookEvent {
  const event = request.headers.get('x-gitlab-event');
  if (!event || !EVENTS.has(event)) {
    return { kind: 'ignored', reason: `Tail does not sync "${event ?? 'unnamed'}" events.` };
  }
  let json: unknown;
  try {
    json = JSON.parse(request.rawBody);
  } catch {
    return { kind: 'ignored', reason: 'The payload is not JSON.' };
  }
  if (event === 'Milestone Hook') {
    return MilestonePayload.safeParse(json).success
      ? { kind: 'milestones' }
      : { kind: 'ignored', reason: 'The milestone payload has no milestone.' };
  }
  if (event === 'Merge Request Hook') {
    const payload = MergeRequestPayload.safeParse(json);
    if (!payload.success) {
      return { kind: 'ignored', reason: 'The merge request payload has no merge request.' };
    }
    const { iid, action } = payload.data.object_attributes;
    if (!action || !MERGE_REQUEST_ACTIONS.has(action)) {
      return { kind: 'ignored', reason: `Merge request "${action ?? 'unnamed'}" changes no link.` };
    }
    return { kind: 'pull_request', externalId: String(iid) };
  }
  if (event === 'Issue Hook') {
    const payload = IssuePayload.safeParse(json);
    if (!payload.success) return { kind: 'ignored', reason: 'The issue payload has no issue.' };
    if (payload.data.object_attributes.confidential) {
      return { kind: 'ignored', reason: 'Confidential issues are not synced.' };
    }
    return { kind: 'issue', externalId: String(payload.data.object_attributes.iid) };
  }
  const payload = NotePayload.safeParse(json);
  if (!payload.success) return { kind: 'ignored', reason: 'The note payload is incomplete.' };
  const { object_attributes: note, issue, event_type } = payload.data;
  if (note.noteable_type !== 'Issue' || !issue) {
    return { kind: 'ignored', reason: 'Only comments on issues are synced.' };
  }
  if (note.system) return { kind: 'ignored', reason: 'System notes are not synced.' };
  if (note.internal || issue.confidential || event_type === 'confidential_note') {
    return { kind: 'ignored', reason: 'Internal notes and confidential issues are not synced.' };
  }
  return { kind: 'comment', issueExternalId: String(issue.iid), externalId: String(note.id) };
}

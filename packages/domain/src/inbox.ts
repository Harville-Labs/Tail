import { z } from 'zod';
import {
  type AlertActivity,
  type AlertFacts,
  describeIssueChange,
  type Relation,
  relationTo,
} from './alerts.ts';
import { describeRelated } from './hierarchy.ts';
import type { UserId } from './ids.ts';

export const INBOX_REASONS = [
  'mentioned',
  'assigned',
  'reported',
  'commented',
  'watching',
] as const;
export const InboxReason = z.enum(INBOX_REASONS);
export type InboxReason = z.infer<typeof InboxReason>;

export const INBOX_REASON_LABELS: Record<InboxReason, string> = {
  mentioned: 'Mentioned',
  assigned: 'Assigned',
  reported: 'Reported',
  commented: 'Commented',
  watching: 'Watching',
};

/** How long a read inbox entry is kept before the daily cleanup deletes it. */
export const INBOX_READ_RETENTION_DAYS = 90;

export type InboxRecipient = { userId: UserId; reason: InboxReason };

/** The Participating rules, whatever the email level. A muted issue still delivers mentions. */
function inboxReason(relation: Relation): InboxReason | null {
  if (relation.mentioned) return 'mentioned';
  if (relation.subscription === false) return null;
  if (relation.assignedNow || relation.assignee) return 'assigned';
  if (relation.reporter) return 'reported';
  if (relation.commenter) return 'commented';
  if (relation.subscription) return 'watching';
  return null;
}

/**
 * Who gets an inbox entry for one activity, and why: every project member the activity concerns,
 * whether or not they have a verified email. Never the person who made the change.
 */
export function inboxRecipients(facts: AlertFacts): InboxRecipient[] {
  const recipients: InboxRecipient[] = [];
  for (const member of facts.members) {
    const relation = relationTo(member.userId, facts);
    const reason = relation && inboxReason(relation);
    if (reason) recipients.push({ userId: member.userId, reason });
  }
  return recipients;
}

/** What happened, in a phrase that follows the actor's name: "commented", "opened the issue". */
export function inboxSummary(
  activity: AlertActivity | null,
  recipient: UserId,
  nameOf: (userId: UserId) => string,
): string {
  switch (activity?.kind) {
    case 'issue.created':
      return 'opened the issue';
    case 'comment.created':
      return 'commented';
    case 'issue.changed':
      return describeIssueChange(activity, recipient, nameOf);
    case 'issue.related':
      return describeRelated(activity.related, 'it');
    default:
      return 'updated the issue';
  }
}

import { z } from 'zod';
import type { ActorRef } from './actor.ts';
import { CommentId, UserId } from './ids.ts';
import { IssueStatus } from './issue.ts';

export const ALERT_LEVELS = ['off', 'mentions', 'participating', 'all'] as const;
export const AlertLevel = z.enum(ALERT_LEVELS);
export type AlertLevel = z.infer<typeof AlertLevel>;
export const DEFAULT_ALERT_LEVEL: AlertLevel = 'participating';

export const ALERT_LEVEL_LABELS: Record<AlertLevel, string> = {
  off: 'Off',
  mentions: 'Mentions and assignments',
  participating: 'Participating',
  all: 'All activity in watched projects',
};

export const ALERT_DELIVERIES = ['immediate', 'digest'] as const;
export const AlertDelivery = z.enum(ALERT_DELIVERIES);
export type AlertDelivery = z.infer<typeof AlertDelivery>;

export const ALERT_REASONS = ['mentioned', 'assigned', 'participating', 'watching'] as const;
export type AlertReason = (typeof ALERT_REASONS)[number];

export const ALERT_REASON_LABELS: Record<AlertReason, string> = {
  mentioned: 'you were mentioned',
  assigned: 'you were assigned',
  participating: 'you are participating in this issue',
  watching: 'you watch this project',
};

/** What happened, as far as email alerts care. Other edits (title, labels, priority) send nothing. */
export type AlertActivity =
  | { kind: 'issue.created'; assigneeId: UserId | null }
  | {
      kind: 'issue.changed';
      status: { from: IssueStatus; to: IssueStatus } | null;
      assignee: { from: UserId | null; to: UserId | null } | null;
    }
  | { kind: 'comment.created'; commentId: CommentId };

const Change = <T extends z.ZodType>(value: T) => z.object({ from: value, to: value });
const UpdatedPayload = z.object({
  changes: z.object({
    status: Change(IssueStatus).optional(),
    assigneeId: Change(UserId.nullable()).optional(),
  }),
});
const CommentPayload = z.object({ commentId: CommentId });

/**
 * Reads an `issue_events` row as an alert activity, or null when it sends no email. Issues that
 * sync imports from GitHub or GitLab send nothing, so connecting a repository floods no one.
 */
export function alertActivity(
  event: { kind: string; actor: ActorRef; payload: unknown },
  assigneeAtCreation: UserId | null,
): AlertActivity | null {
  switch (event.kind) {
    case 'issue.created':
      return event.actor.kind === 'sync'
        ? null
        : { kind: 'issue.created', assigneeId: assigneeAtCreation };
    case 'issue.updated': {
      const parsed = UpdatedPayload.safeParse(event.payload);
      if (!parsed.success) return null;
      const { status, assigneeId } = parsed.data.changes;
      if (!status && !assigneeId) return null;
      return {
        kind: 'issue.changed',
        status: status ?? null,
        assignee: assigneeId ?? null,
      };
    }
    case 'comment.created': {
      const parsed = CommentPayload.safeParse(event.payload);
      return parsed.success ? { kind: 'comment.created', commentId: parsed.data.commentId } : null;
    }
    default:
      return null;
  }
}

export type AlertMember = { userId: UserId; level: AlertLevel };

/** Everything that decides who hears about one activity on one issue. */
export type AlertFacts = {
  activity: AlertActivity;
  actorUserId: UserId | null;
  reporterId: UserId | null;
  assigneeId: UserId | null;
  commenterIds: ReadonlySet<UserId>;
  mentionedIds: ReadonlySet<UserId>;
  /** Explicit issue subscriptions: true is Watch, false is Mute. */
  subscriptions: ReadonlyMap<UserId, boolean>;
  projectWatcherIds: ReadonlySet<UserId>;
  /** Project members with a verified email, each with their level for this project. */
  members: readonly AlertMember[];
};

export type AlertRecipient = { userId: UserId; reason: AlertReason };

function newAssignee(activity: AlertActivity): UserId | null {
  if (activity.kind === 'issue.created') return activity.assigneeId;
  if (activity.kind === 'issue.changed') return activity.assignee?.to ?? null;
  return null;
}

function reasonFor(member: AlertMember, facts: AlertFacts): AlertReason | null {
  const { userId, level } = member;
  if (userId === facts.actorUserId || level === 'off') return null;
  if (facts.mentionedIds.has(userId)) return 'mentioned';
  if (newAssignee(facts.activity) === userId) return 'assigned';
  if (level === 'mentions') return null;
  const subscribed = facts.subscriptions.get(userId);
  if (subscribed === false) return null;
  if (
    subscribed === true ||
    facts.reporterId === userId ||
    facts.assigneeId === userId ||
    facts.commenterIds.has(userId)
  ) {
    return 'participating';
  }
  if (level === 'all' && facts.projectWatcherIds.has(userId)) return 'watching';
  return null;
}

/** Who gets an email about one activity, and why. Never the person who made the change. */
export function alertRecipients(facts: AlertFacts): AlertRecipient[] {
  const recipients: AlertRecipient[] = [];
  for (const member of facts.members) {
    const reason = reasonFor(member, facts);
    if (reason) recipients.push({ userId: member.userId, reason });
  }
  return recipients;
}

export type MentionCandidate = { userId: UserId; name: string; email: string };

const MENTION = /(?<![\w@.])@([\w.+-]+(?:@[\w-]+(?:\.[\w-]+)+)?)/g;

const squash = (text: string) => text.replace(/\s+/g, '').toLowerCase();

/**
 * Finds `@name` and `@email` mentions of project members in Markdown. A name matches with its
 * spaces removed, so Ada Lovelace is `@AdaLovelace`. Code spans and blocks are skipped.
 */
export function findMentions(
  text: string,
  members: readonly MentionCandidate[],
): ReadonlySet<UserId> {
  const prose = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const found = new Set<UserId>();
  for (const match of prose.matchAll(MENTION)) {
    const token = (match[1] ?? '').replace(/[.,;:!?]+$/, '').toLowerCase();
    for (const member of members) {
      if (member.email.toLowerCase() === token || squash(member.name) === token) {
        found.add(member.userId);
      }
    }
  }
  return found;
}

export const DigestHour = z.number().int().min(0).max(23);

export const TimeZone = z
  .string()
  .trim()
  .min(1)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'must be an IANA time zone, such as Europe/Berlin');

/** The local date (YYYY-MM-DD) and hour at `now` in `timeZone`. */
export function localClock(now: Date, timeZone: string): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) };
}

/**
 * Whether a daily digest is due, and for which local date. It is due from the chosen hour until
 * the day ends, once per local date, so a worker that was down at that hour catches up.
 */
export function digestDue(
  schedule: { digestHour: number; timeZone: string; lastDigestOn: string | null },
  now: Date,
): { due: boolean; date: string } {
  const { date, hour } = localClock(now, schedule.timeZone);
  return { due: hour >= schedule.digestHour && schedule.lastDigestOn !== date, date };
}

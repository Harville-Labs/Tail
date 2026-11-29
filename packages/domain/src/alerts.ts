import { z } from 'zod';
import type { ActorRef } from './actor.ts';
import { cycleLabel } from './cycles.ts';
import { RelatedPayload } from './hierarchy.ts';
import { CommentId, UserId } from './ids.ts';
import { DueDate, formatDueDate } from './planning.ts';
import { StatusRef } from './status.ts';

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

type FromTo<T> = { from: T; to: T };

/**
 * What happened, as far as email alerts care. Other edits (title, labels, priority, estimate)
 * send nothing. A relation event alerts both issues' participants, since each issue records
 * its own side.
 */
export type AlertActivity =
  | { kind: 'issue.created'; assigneeId: UserId | null }
  | {
      kind: 'issue.changed';
      status: FromTo<StatusRef> | null;
      assignee: FromTo<UserId | null> | null;
      /** Milestone titles. */
      milestone: FromTo<string | null> | null;
      dueDate: FromTo<string | null> | null;
      /** Cycle labels, like `Cycle 12`. */
      cycle: FromTo<string | null> | null;
    }
  | { kind: 'comment.created'; commentId: CommentId }
  | { kind: 'issue.related'; related: RelatedPayload };

const Change = <T extends z.ZodType>(value: T) => z.object({ from: value, to: value });
const MilestoneSnapshot = z.object({ title: z.string() }).nullable();
const CycleSnapshot = z.object({ number: z.number().int(), name: z.string() }).nullable();
const cycleText = (cycle: z.infer<typeof CycleSnapshot>) => (cycle ? cycleLabel(cycle) : null);
const UpdatedPayload = z.object({
  changes: z.object({
    status: Change(StatusRef).optional(),
    assigneeId: Change(UserId.nullable()).optional(),
    milestone: Change(MilestoneSnapshot).optional(),
    dueDate: Change(DueDate.nullable()).optional(),
    cycle: Change(CycleSnapshot).optional(),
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
      const { status, assigneeId, milestone, dueDate, cycle } = parsed.data.changes;
      if (!status && !assigneeId && !milestone && !dueDate && !cycle) return null;
      return {
        kind: 'issue.changed',
        status: status ?? null,
        assignee: assigneeId ?? null,
        milestone: milestone
          ? { from: milestone.from?.title ?? null, to: milestone.to?.title ?? null }
          : null,
        dueDate: dueDate ?? null,
        cycle: cycle ? { from: cycleText(cycle.from), to: cycleText(cycle.to) } : null,
      };
    }
    case 'issue.related': {
      const parsed = RelatedPayload.safeParse(event.payload);
      return parsed.success ? { kind: 'issue.related', related: parsed.data } : null;
    }
    case 'comment.created': {
      const parsed = CommentPayload.safeParse(event.payload);
      return parsed.success ? { kind: 'comment.created', commentId: parsed.data.commentId } : null;
    }
    default:
      return null;
  }
}

export type AlertMember = { userId: UserId; level: AlertLevel; verifiedEmail: boolean };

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
  /** Every project member, with their email level for this project. */
  members: readonly AlertMember[];
};

export type AlertRecipient = { userId: UserId; reason: AlertReason };

/** How one member stands to one activity. Email and the inbox each decide from this. */
export type Relation = {
  mentioned: boolean;
  assignedNow: boolean;
  assignee: boolean;
  reporter: boolean;
  commenter: boolean;
  /** true is Watch, false is Mute, undefined is neither. */
  subscription: boolean | undefined;
  projectWatcher: boolean;
};

function newAssignee(activity: AlertActivity): UserId | null {
  if (activity.kind === 'issue.created') return activity.assigneeId;
  if (activity.kind === 'issue.changed') return activity.assignee?.to ?? null;
  return null;
}

/** How `userId` stands to the activity, or null for the person who made the change. */
export function relationTo(userId: UserId, facts: AlertFacts): Relation | null {
  if (userId === facts.actorUserId) return null;
  return {
    mentioned: facts.mentionedIds.has(userId),
    assignedNow: newAssignee(facts.activity) === userId,
    assignee: facts.assigneeId === userId,
    reporter: facts.reporterId === userId,
    commenter: facts.commenterIds.has(userId),
    subscription: facts.subscriptions.get(userId),
    projectWatcher: facts.projectWatcherIds.has(userId),
  };
}

function reasonFor(level: AlertLevel, relation: Relation): AlertReason | null {
  if (level === 'off') return null;
  if (relation.mentioned) return 'mentioned';
  if (relation.assignedNow) return 'assigned';
  if (level === 'mentions' || relation.subscription === false) return null;
  if (relation.subscription || relation.reporter || relation.assignee || relation.commenter) {
    return 'participating';
  }
  if (level === 'all' && relation.projectWatcher) return 'watching';
  return null;
}

/**
 * Who gets an email about one activity, and why: members with a verified email, at their level.
 * Never the person who made the change.
 */
export function alertRecipients(facts: AlertFacts): AlertRecipient[] {
  const recipients: AlertRecipient[] = [];
  for (const member of facts.members) {
    const relation = member.verifiedEmail ? relationTo(member.userId, facts) : null;
    const reason = relation && reasonFor(member.level, relation);
    if (reason) recipients.push({ userId: member.userId, reason });
  }
  return recipients;
}

/** The changes part of an alert's sentence, from the recipient's point of view. */
export function describeIssueChange(
  change: Extract<AlertActivity, { kind: 'issue.changed' }>,
  recipient: UserId,
  nameOf: (userId: UserId) => string,
): string {
  const parts: string[] = [];
  if (change.status) {
    const { from, to } = change.status;
    parts.push(`changed the status from ${from.name} to ${to.name}`);
  }
  if (change.assignee) {
    const { to } = change.assignee;
    parts.push(
      to === null
        ? 'removed the assignee'
        : `assigned it to ${to === recipient ? 'you' : nameOf(to)}`,
    );
  }
  if (change.milestone) {
    const { from, to } = change.milestone;
    parts.push(to === null ? `removed it from milestone ${from}` : `added it to milestone ${to}`);
  }
  if (change.dueDate) {
    const { to } = change.dueDate;
    parts.push(to === null ? 'removed the due date' : `set the due date to ${formatDueDate(to)}`);
  }
  if (change.cycle) {
    const { from, to } = change.cycle;
    if (to === null) parts.push(`removed it from ${from}`);
    else if (from === null) parts.push(`added it to ${to}`);
    else parts.push(`moved it from ${from} to ${to}`);
  }
  return parts.join(' and ');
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

const SUPPORTED_TIME_ZONES: ReadonlySet<string> = new Set([
  ...Intl.supportedValuesOf('timeZone'),
  'UTC',
]);

/**
 * Whether a zone is one the runtime lists in `Intl.supportedValuesOf('timeZone')`, directly or
 * as an alias of a listed zone (browsers and servers can name the same zone differently, like
 * Europe/Kiev and Europe/Kyiv).
 */
/**
 * Whether the runtime knows `zone` as an IANA time zone, aliases included. Runtimes disagree on
 * which alias is canonical (Europe/Kiev and Europe/Kyiv), so this asks the runtime instead of
 * matching its list.
 */
export function isSupportedTimeZone(zone: string): boolean {
  if (SUPPORTED_TIME_ZONES.has(zone)) return true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export const TimeZone = z
  .string()
  .trim()
  .min(1)
  .refine(isSupportedTimeZone, 'must be an IANA time zone, such as Europe/Berlin');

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

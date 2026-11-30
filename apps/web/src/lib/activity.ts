import {
  type ActorRef,
  cycleLabel,
  describeRelated,
  formatDueDate,
  formatPoints,
  type IssueEventKind,
  IssuePriority,
  IssueType,
  RelatedPayload,
  StatusRef,
} from '@tail/domain';
import { PRIORITY_LABELS, TYPE_LABELS } from './issues.ts';

export type EventInput = {
  id: string;
  actor: ActorRef;
  kind: IssueEventKind;
  payload: Record<string, unknown>;
  createdAt: Date;
};

export type ActivityEntry = { id: string; actor: string; text: string; at: Date };

/** A comment as the issue timeline shows it. */
export type TimelineComment = {
  id: string;
  author: { id: string; name: string } | null;
  externalAuthor: string | null;
  body: string;
  source: string;
  createdAt: Date;
  updatedAt: Date;
};

/** Names the activity feed needs: users by id, and integrations by id. */
export type Names = {
  users: ReadonlyMap<string, string>;
  integrations?: ReadonlyMap<string, string>;
};

function actorName(actor: ActorRef, names: Names): string {
  switch (actor.kind) {
    case 'user':
      return names.users.get(actor.userId) ?? 'A former member';
    case 'intake':
      return 'Feedback form';
    case 'sync':
      return names.integrations?.get(actor.integrationId) ?? 'Sync';
    case 'system':
      return 'Tail';
  }
}

type Change = { from?: unknown; to?: unknown; edited?: boolean };

function label(field: string, value: unknown, names: Names): string {
  if (value === null || value === undefined) return field === 'assigneeId' ? 'nobody' : 'none';
  if (field === 'status') {
    const status = StatusRef.safeParse(value);
    if (status.success) return status.data.name;
  }
  if (field === 'priority' && IssuePriority.safeParse(value).success) {
    return PRIORITY_LABELS[value as IssuePriority];
  }
  if (field === 'type' && IssueType.safeParse(value).success)
    return TYPE_LABELS[value as IssueType];
  if (field === 'assigneeId') return names.users.get(String(value)) ?? 'a former member';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'none';
  return String(value);
}

const FIELD_NAMES: Record<string, string> = {
  title: 'the title',
  status: 'status',
  priority: 'priority',
  type: 'type',
  assigneeId: 'the assignee',
  labels: 'labels',
};

function milestoneTitle(value: unknown): string {
  const title = (value as { title?: unknown } | null)?.title;
  return typeof title === 'string' ? title : 'a deleted milestone';
}

function cycleName(value: unknown): string {
  const cycle = value as { number?: unknown; name?: unknown } | null;
  return typeof cycle?.number === 'number'
    ? cycleLabel({ number: cycle.number, name: typeof cycle.name === 'string' ? cycle.name : '' })
    : 'a cycle';
}

function describePlanning(field: string, change: Change): string | null {
  const { from, to } = change;
  if (field === 'cycle') {
    if (to === null) return `removed this from ${cycleName(from)}`;
    if (from === null) return `added this to ${cycleName(to)}`;
    return `moved this from ${cycleName(from)} to ${cycleName(to)}`;
  }
  if (field === 'milestone') {
    if (to === null) return `removed this from milestone ${milestoneTitle(from)}`;
    if (from === null) return `added this to milestone ${milestoneTitle(to)}`;
    return `moved this from milestone ${milestoneTitle(from)} to ${milestoneTitle(to)}`;
  }
  if (field === 'dueDate') {
    return typeof to === 'string'
      ? `set the due date to ${formatDueDate(to)}`
      : 'removed the due date';
  }
  if (field === 'estimate') {
    return typeof to === 'number'
      ? `set the estimate to ${formatPoints(to)}`
      : 'removed the estimate';
  }
  return null;
}

function describeChange(field: string, change: Change, names: Names): string {
  if (field === 'body') return 'edited the description';
  const planning = describePlanning(field, change);
  if (planning !== null) return planning;
  if (field === 'assigneeId' && change.to === null) return 'removed the assignee';
  if (field === 'assigneeId' && change.from === null) {
    return `assigned ${label(field, change.to, names)}`;
  }
  const name = FIELD_NAMES[field] ?? field;
  return `changed ${name} from ${label(field, change.from, names)} to ${label(field, change.to, names)}`;
}

const PULL_REQUEST_DOING: Record<string, string> = {
  open: 'opened',
  draft: 'opened as a draft',
  merged: 'merged',
  closed: 'closed',
};

/**
 * " because pull request #12 was merged", when sync moved the issue for a pull request, or why
 * Tail moved it out of a cycle that ended.
 */
function because(payload: Record<string, unknown>): string {
  const reason = payload.reason as
    | { pullRequest?: { number?: unknown; state?: unknown }; cycleEnded?: unknown }
    | undefined;
  if (reason?.cycleEnded === true) return ' because the cycle ended with it still open';
  const pr = reason?.pullRequest;
  if (!pr || typeof pr.number !== 'number') return '';
  const doing = PULL_REQUEST_DOING[String(pr.state)];
  return doing ? ` because #${pr.number} was ${doing}` : ` because of #${pr.number}`;
}

/** One readable line per change, so a status move and a relabel read as two entries. */
export function describeEvents(events: readonly EventInput[], names: Names): ActivityEntry[] {
  return events.flatMap((event): ActivityEntry[] => {
    const actor = actorName(event.actor, names);
    const at = event.createdAt;
    switch (event.kind) {
      case 'issue.created':
        return [{ id: event.id, actor, text: 'opened this issue', at }];
      case 'comment.created':
        return [{ id: event.id, actor, text: 'commented', at }];
      case 'comment.edited':
        return [{ id: event.id, actor, text: 'edited a comment', at }];
      case 'comment.deleted':
        return [{ id: event.id, actor, text: 'deleted a comment', at }];
      case 'sync.transferred': {
        const { repo, externalNumber } = event.payload;
        const where =
          typeof repo === 'string' && typeof externalNumber === 'number'
            ? ` ${repo}#${externalNumber}`
            : '';
        return [{ id: event.id, actor, text: `followed its copy, moved to${where}`, at }];
      }
      case 'sync.conflict':
        return [{ id: event.id, actor, text: 'resolved a sync conflict', at }];
      case 'sync.unlinked': {
        const number = event.payload.externalNumber;
        const which = typeof number === 'number' ? ` #${number}` : '';
        const text =
          event.payload.reason === 'transferred'
            ? `unlinked this issue: its copy${which} was moved to a repository this project does not sync`
            : `unlinked this issue: its copy${which} was deleted, moved, or made private on the provider`;
        return [{ id: event.id, actor, text, at }];
      }
      case 'issue.related': {
        const payload = RelatedPayload.safeParse(event.payload);
        return payload.success
          ? [{ id: event.id, actor, text: describeRelated(payload.data), at }]
          : [];
      }
      case 'issue.updated': {
        const changes = (event.payload.changes ?? {}) as Record<string, Change>;
        const reason = because(event.payload);
        return Object.entries(changes).map(([field, change]) => ({
          id: `${event.id}:${field}`,
          actor,
          text: describeChange(field, change, names) + reason,
          at,
        }));
      }
      default: {
        const _exhaustive: never = event.kind;
        return _exhaustive;
      }
    }
  });
}

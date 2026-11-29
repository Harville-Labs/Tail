import {
  type ActorRef,
  type IssueEventKind,
  IssuePriority,
  IssueStatus,
  IssueType,
} from '@tail/domain';
import { PRIORITY_LABELS, STATUS_LABELS, TYPE_LABELS } from './issues.ts';

export type EventInput = {
  id: string;
  actor: ActorRef;
  kind: IssueEventKind;
  payload: Record<string, unknown>;
  createdAt: Date;
};

export type ActivityEntry = { id: string; actor: string; text: string; at: Date };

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
  }
}

type Change = { from?: unknown; to?: unknown; edited?: boolean };

function label(field: string, value: unknown, names: Names): string {
  if (value === null || value === undefined) return field === 'assigneeId' ? 'nobody' : 'none';
  if (field === 'status' && IssueStatus.safeParse(value).success) {
    return STATUS_LABELS[value as IssueStatus];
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

function describeChange(field: string, change: Change, names: Names): string {
  if (field === 'body') return 'edited the description';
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

/** " because pull request #12 was merged", when sync moved the issue for a pull request. */
function because(payload: Record<string, unknown>): string {
  const reason = payload.reason as
    | { pullRequest?: { number?: unknown; state?: unknown } }
    | undefined;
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
      case 'sync.conflict':
        return [{ id: event.id, actor, text: 'resolved a sync conflict', at }];
      case 'sync.unlinked': {
        const number = event.payload.externalNumber;
        const which = typeof number === 'number' ? ` #${number}` : '';
        return [
          {
            id: event.id,
            actor,
            text: `unlinked this issue: its copy${which} was deleted, moved, or made private on the provider`,
            at,
          },
        ];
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

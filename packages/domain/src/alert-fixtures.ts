import type { AlertActivity, AlertFacts, AlertLevel } from './alerts.ts';
import { CommentId, UserId } from './ids.ts';
import { statusRef } from './testing.ts';

export const uuid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const id = (n: number) => UserId.parse(uuid(n));
export const ME = id(1);
export const ACTOR = id(2);
export const OTHER = id(3);

export type Role =
  | 'actor'
  | 'unrelated'
  | 'reporter'
  | 'assignee'
  | 'new assignee'
  | 'commenter'
  | 'mentioned'
  | 'watcher'
  | 'muted reporter'
  | 'muted but mentioned'
  | 'project watcher'
  | 'muted project watcher';

export const ROLES: readonly Role[] = [
  'actor',
  'unrelated',
  'reporter',
  'assignee',
  'new assignee',
  'commenter',
  'mentioned',
  'watcher',
  'muted reporter',
  'muted but mentioned',
  'project watcher',
  'muted project watcher',
];

export const ACTIVITIES: Record<string, (assignee: UserId | null) => AlertActivity> = {
  'issue created': (assignee) => ({ kind: 'issue.created', assigneeId: assignee }),
  'status changed': () => ({
    kind: 'issue.changed',
    status: { from: statusRef('Todo'), to: statusRef('Done') },
    assignee: null,
    milestone: null,
    dueDate: null,
    cycle: null,
  }),
  'assignee changed': (assignee) => ({
    kind: 'issue.changed',
    status: null,
    assignee: { from: OTHER, to: assignee },
    milestone: null,
    dueDate: null,
    cycle: null,
  }),
  'comment added': () => ({ kind: 'comment.created', commentId: CommentId.parse(uuid(9)) }),
};

export const ASSIGNING = new Set(['issue created', 'assignee changed']);

/** Puts ME in `role` on an issue that ACTOR just changed. */
export function facts(role: Role, level: AlertLevel, event: string): AlertFacts {
  const assigneeId = role === 'assignee' || role === 'new assignee' ? ME : OTHER;
  const newAssignee = role === 'new assignee' && ASSIGNING.has(event) ? ME : OTHER;
  const make = ACTIVITIES[event];
  if (!make) throw new Error(`Unknown event ${event}`);
  const muted = role.startsWith('muted');
  return {
    activity: make(newAssignee),
    actorUserId: role === 'actor' ? ME : ACTOR,
    reporterId: role === 'reporter' || role === 'muted reporter' || role === 'actor' ? ME : OTHER,
    assigneeId,
    commenterIds: new Set(role === 'commenter' ? [ME, OTHER] : [OTHER]),
    mentionedIds: new Set(role === 'mentioned' || role === 'muted but mentioned' ? [ME] : []),
    subscriptions: new Map<UserId, boolean>(
      role === 'watcher' ? [[ME, true]] : muted ? [[ME, false]] : [],
    ),
    projectWatcherIds: new Set(role.endsWith('project watcher') ? [ME] : []),
    members: [
      { userId: ME, level, verifiedEmail: true },
      { userId: ACTOR, level: 'all', verifiedEmail: true },
    ],
  };
}

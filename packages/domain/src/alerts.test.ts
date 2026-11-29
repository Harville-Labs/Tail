import { describe, expect, test } from 'bun:test';
import {
  ALERT_LEVELS,
  type AlertActivity,
  type AlertFacts,
  type AlertLevel,
  type AlertReason,
  alertActivity,
  alertRecipients,
  digestDue,
  findMentions,
  localClock,
} from './alerts.ts';
import { CommentId, IntakeKeyId, IntegrationId, UserId } from './ids.ts';

const uuid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const id = (n: number) => UserId.parse(uuid(n));
const ME = id(1);
const ACTOR = id(2);
const OTHER = id(3);

type Role =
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

const ROLES: readonly Role[] = [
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

const ACTIVITIES: Record<string, (assignee: UserId | null) => AlertActivity> = {
  'issue created': (assignee) => ({ kind: 'issue.created', assigneeId: assignee }),
  'status changed': () => ({
    kind: 'issue.changed',
    status: { from: 'todo', to: 'done' },
    assignee: null,
  }),
  'assignee changed': (assignee) => ({
    kind: 'issue.changed',
    status: null,
    assignee: { from: OTHER, to: assignee },
  }),
  'comment added': () => ({ kind: 'comment.created', commentId: CommentId.parse(uuid(9)) }),
};

const ASSIGNING = new Set(['issue created', 'assignee changed']);

/** Puts ME in `role` on an issue that ACTOR just changed. */
function facts(role: Role, level: AlertLevel, event: string): AlertFacts {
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
      { userId: ME, level },
      { userId: ACTOR, level: 'all' },
    ],
  };
}

/** The rules, written out as a table: what ME gets at each level. */
function expected(role: Role, level: AlertLevel, event: string): AlertReason | null {
  if (level === 'off' || role === 'actor') return null;
  if (role === 'mentioned' || role === 'muted but mentioned') return 'mentioned';
  const assignedNow = role === 'new assignee' && ASSIGNING.has(event);
  if (assignedNow) return 'assigned';
  if (level === 'mentions') return null;
  switch (role) {
    case 'reporter':
    case 'assignee':
    case 'new assignee':
    case 'commenter':
    case 'watcher':
      return 'participating';
    case 'project watcher':
      return level === 'all' ? 'watching' : null;
    default:
      return null;
  }
}

describe('alertRecipients', () => {
  for (const event of Object.keys(ACTIVITIES)) {
    for (const level of ALERT_LEVELS) {
      for (const role of ROLES) {
        test(`${event}, level ${level}, ${role}: ${expected(role, level, event) ?? 'no email'}`, () => {
          const mine = alertRecipients(facts(role, level, event)).find((r) => r.userId === ME);
          expect(mine?.reason ?? null).toBe(expected(role, level, event));
        });
      }
    }
  }

  test('the actor never gets an email about their own change, even when they mention themselves', () => {
    const recipients = alertRecipients({
      ...facts('actor', 'all', 'comment added'),
      mentionedIds: new Set([ME]),
      projectWatcherIds: new Set([ME]),
      subscriptions: new Map([[ME, true]]),
    });
    expect(recipients.map((r) => r.userId)).not.toContain(ME);
  });

  test('people who are not project members with a verified email get nothing', () => {
    const recipients = alertRecipients({
      ...facts('mentioned', 'all', 'comment added'),
      members: [],
    });
    expect(recipients).toEqual([]);
  });
});

describe('alertActivity', () => {
  const user = { kind: 'user' as const, userId: ACTOR };

  test('an issue created by a person or the intake form alerts, one imported by sync does not', () => {
    expect(alertActivity({ kind: 'issue.created', actor: user, payload: {} }, ME)).toEqual({
      kind: 'issue.created',
      assigneeId: ME,
    });
    const intake = { kind: 'intake' as const, intakeKeyId: IntakeKeyId.parse(uuid(5)) };
    expect(alertActivity({ kind: 'issue.created', actor: intake, payload: {} }, null)?.kind).toBe(
      'issue.created',
    );
    const sync = { kind: 'sync' as const, integrationId: IntegrationId.parse(uuid(6)) };
    expect(alertActivity({ kind: 'issue.created', actor: sync, payload: {} }, null)).toBeNull();
  });

  test('status and assignee changes alert; title, label, and priority edits do not', () => {
    const changed = alertActivity(
      {
        kind: 'issue.updated',
        actor: user,
        payload: {
          changes: { status: { from: 'todo', to: 'done' }, assigneeId: { from: null, to: ME } },
        },
      },
      null,
    );
    expect(changed).toEqual({
      kind: 'issue.changed',
      status: { from: 'todo', to: 'done' },
      assignee: { from: null, to: ME },
    });
    const retitled = {
      changes: { title: { from: 'a', to: 'b' }, priority: { from: 'low', to: 'high' } },
    };
    expect(
      alertActivity({ kind: 'issue.updated', actor: user, payload: retitled }, null),
    ).toBeNull();
  });

  test('a comment alerts and carries its id; sync conflicts do not alert', () => {
    const commentId = CommentId.parse(uuid(7));
    expect(
      alertActivity({ kind: 'comment.created', actor: user, payload: { commentId } }, null),
    ).toEqual({ kind: 'comment.created', commentId });
    expect(alertActivity({ kind: 'sync.conflict', actor: user, payload: {} }, null)).toBeNull();
  });
});

describe('findMentions', () => {
  const members = [
    { userId: ME, name: 'Ada Lovelace', email: 'ada@example.com' },
    { userId: OTHER, name: 'Grace', email: 'grace@example.org' },
  ];

  test('matches a squashed name or an email, case-insensitively, with trailing punctuation', () => {
    expect([...findMentions('Thanks @adalovelace, and @GRACE@example.org.', members)]).toEqual([
      ME,
      OTHER,
    ]);
  });

  test('ignores email addresses in prose, unknown names, and code', () => {
    const text = 'Mail ada@example.com or @nobody. `@grace` and\n```\n@AdaLovelace\n```';
    expect([...findMentions(text, members)]).toEqual([]);
  });
});

describe('digestDue', () => {
  const at = new Date('2026-03-10T07:30:00Z');

  test('reads the local date and hour in the user time zone', () => {
    expect(localClock(at, 'America/New_York')).toEqual({ date: '2026-03-10', hour: 3 });
    expect(localClock(at, 'Asia/Tokyo')).toEqual({ date: '2026-03-10', hour: 16 });
  });

  test('is due once the chosen hour arrives, once per local date', () => {
    const berlin = { timeZone: 'Europe/Berlin', lastDigestOn: null };
    expect(digestDue({ ...berlin, digestHour: 8 }, at)).toEqual({ due: true, date: '2026-03-10' });
    expect(digestDue({ ...berlin, digestHour: 9 }, at).due).toBe(false);
    expect(digestDue({ ...berlin, digestHour: 8, lastDigestOn: '2026-03-10' }, at).due).toBe(false);
  });
});

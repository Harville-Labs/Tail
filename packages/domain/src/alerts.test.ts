import { describe, expect, test } from 'bun:test';
import {
  ACTIVITIES,
  ACTOR,
  ASSIGNING,
  facts,
  ME,
  OTHER,
  ROLES,
  type Role,
  uuid,
} from './alert-fixtures.ts';
import {
  ALERT_LEVELS,
  type AlertLevel,
  type AlertReason,
  alertActivity,
  alertRecipients,
  digestDue,
  findMentions,
  isSupportedTimeZone,
  localClock,
  TimeZone,
} from './alerts.ts';
import { describeRelated } from './hierarchy.ts';
import { CommentId, IntakeKeyId, IntegrationId, IssueId } from './ids.ts';
import { inboxSummary } from './inbox.ts';
import { statusRef } from './testing.ts';

const TODO = statusRef('Todo');
const DONE = statusRef('Done');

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
    const mentioned = facts('mentioned', 'all', 'comment added');
    expect(alertRecipients({ ...mentioned, members: [] })).toEqual([]);
    const unverified = mentioned.members.map((m) => ({ ...m, verifiedEmail: false }));
    expect(alertRecipients({ ...mentioned, members: unverified })).toEqual([]);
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
          changes: { status: { from: TODO, to: DONE }, assigneeId: { from: null, to: ME } },
        },
      },
      null,
    );
    expect(changed).toEqual({
      kind: 'issue.changed',
      status: { from: TODO, to: DONE },
      assignee: { from: null, to: ME },
      milestone: null,
      dueDate: null,
      cycle: null,
    });
    const retitled = {
      changes: { title: { from: 'a', to: 'b' }, priority: { from: 'low', to: 'high' } },
    };
    expect(
      alertActivity({ kind: 'issue.updated', actor: user, payload: retitled }, null),
    ).toBeNull();
  });

  test('milestone and due date changes alert; an estimate change does not', () => {
    const planned = alertActivity(
      {
        kind: 'issue.updated',
        actor: user,
        payload: {
          changes: {
            milestone: { from: null, to: { id: uuid(5), title: 'v1.0' } },
            dueDate: { from: null, to: '2026-12-01' },
          },
        },
      },
      null,
    );
    expect(planned).toMatchObject({
      milestone: { from: null, to: 'v1.0' },
      dueDate: { from: null, to: '2026-12-01' },
    });
    const estimated = { changes: { estimate: { from: null, to: 3 } } };
    expect(
      alertActivity({ kind: 'issue.updated', actor: user, payload: estimated }, null),
    ).toBeNull();
  });

  test('a cycle change alerts with the cycle labels', () => {
    const moved = alertActivity(
      {
        kind: 'issue.updated',
        actor: { kind: 'system' },
        payload: {
          changes: {
            cycle: {
              from: { id: uuid(5), number: 3, name: '' },
              to: { id: uuid(6), number: 4, name: 'Launch' },
            },
          },
          reason: { cycleEnded: true },
        },
      },
      null,
    );
    expect(moved).toMatchObject({ cycle: { from: 'Cycle 3', to: 'Cycle 4: Launch' } });
  });

  test('a comment alerts and carries its id; sync conflicts do not alert', () => {
    const commentId = CommentId.parse(uuid(7));
    expect(
      alertActivity({ kind: 'comment.created', actor: user, payload: { commentId } }, null),
    ).toEqual({ kind: 'comment.created', commentId });
    expect(alertActivity({ kind: 'sync.conflict', actor: user, payload: {} }, null)).toBeNull();
  });

  test('editing or deleting a comment, and sync moving an issue, alert no one', () => {
    const payload = { commentId: CommentId.parse(uuid(7)) };
    for (const kind of ['comment.edited', 'comment.deleted', 'sync.transferred']) {
      expect(alertActivity({ kind, actor: user, payload }, null)).toBeNull();
    }
  });
});

describe('relation events', () => {
  const user = { kind: 'user' as const, userId: ACTOR };
  const issue = { id: IssueId.parse(uuid(8)), key: 'OPS-4' };

  test('a relation event alerts and reads from each issue’s side', () => {
    const payload = { relation: 'blocked_by' as const, action: 'added' as const, issue };
    const activity = alertActivity({ kind: 'issue.related', actor: user, payload }, null);
    expect(activity).toEqual({ kind: 'issue.related', related: payload });
    if (activity?.kind !== 'issue.related') throw new Error('Not a relation event');
    expect(describeRelated(activity.related, 'TAIL-1')).toBe('marked TAIL-1 as blocked by OPS-4');
    expect(inboxSummary(activity, ME, () => '')).toBe('marked it as blocked by OPS-4');
    expect(describeRelated({ relation: 'duplicated_by', action: 'removed', issue }, 'TAIL-1')).toBe(
      'marked OPS-4 as not a duplicate of TAIL-1',
    );
    expect(describeRelated({ relation: 'sub_issue', action: 'added', issue })).toBe(
      'added sub-issue OPS-4 to this issue',
    );
  });

  test('a malformed relation payload sends nothing', () => {
    expect(
      alertActivity({ kind: 'issue.related', actor: user, payload: { relation: 'cousin' } }, null),
    ).toBeNull();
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

describe('digest time zones', () => {
  test('listed zones and their aliases pass, anything else does not', () => {
    expect(isSupportedTimeZone('America/Chicago')).toBe(true);
    expect(isSupportedTimeZone('UTC')).toBe(true);
    expect(isSupportedTimeZone('Europe/Kiev')).toBe(true);
    expect(isSupportedTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(TimeZone.safeParse(' Europe/Berlin ').data).toBe('Europe/Berlin');
    expect(TimeZone.safeParse('not a zone').success).toBe(false);
  });
});

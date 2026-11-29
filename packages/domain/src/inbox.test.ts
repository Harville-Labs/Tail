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
} from './alert-fixtures.ts';
import { ALERT_LEVELS } from './alerts.ts';
import { type InboxReason, inboxRecipients, inboxSummary } from './inbox.ts';
import { statusRef } from './testing.ts';

/** The inbox rules, written out as a table: Participating at every email level. */
function expected(role: Role): InboxReason | null {
  switch (role) {
    case 'mentioned':
    case 'muted but mentioned':
      return 'mentioned';
    case 'assignee':
    case 'new assignee':
      return 'assigned';
    case 'reporter':
      return 'reported';
    case 'commenter':
      return 'commented';
    case 'watcher':
      return 'watching';
    default:
      return null;
  }
}

describe('inboxRecipients', () => {
  for (const event of Object.keys(ACTIVITIES)) {
    for (const level of ALERT_LEVELS) {
      for (const role of ROLES) {
        test(`${event}, email level ${level}, ${role}: ${expected(role) ?? 'no entry'}`, () => {
          const mine = inboxRecipients(facts(role, level, event)).find((r) => r.userId === ME);
          expect(mine?.reason ?? null).toBe(expected(role));
        });
      }
    }
  }

  test('a newly assigned person is told they were assigned, even with email off', () => {
    for (const event of ASSIGNING) {
      const mine = inboxRecipients(facts('new assignee', 'off', event)).find(
        (r) => r.userId === ME,
      );
      expect(mine?.reason).toBe('assigned');
    }
  });

  test('members without a verified email still get entries', () => {
    const mentioned = facts('mentioned', 'off', 'comment added');
    const unverified = mentioned.members.map((m) => ({ ...m, verifiedEmail: false }));
    expect(inboxRecipients({ ...mentioned, members: unverified })).toEqual([
      { userId: ME, reason: 'mentioned' },
    ]);
  });

  test('the actor never gets an entry for their own change, even when they mention themselves', () => {
    const recipients = inboxRecipients({
      ...facts('actor', 'all', 'comment added'),
      mentionedIds: new Set([ME, ACTOR]),
      subscriptions: new Map([[ME, true]]),
    });
    expect(recipients.map((r) => r.userId)).not.toContain(ME);
  });

  test('a muted issue delivers mentions only, not assignments', () => {
    const muted = facts('muted reporter', 'all', 'assignee changed');
    const assignedWhileMuted = {
      ...muted,
      activity: { ...muted.activity, assignee: { from: null, to: ME } },
    } as typeof muted;
    expect(inboxRecipients(assignedWhileMuted).find((r) => r.userId === ME)).toBeUndefined();
  });
});

describe('inboxSummary', () => {
  const nameOf = (userId: string) => (userId === OTHER ? 'Grace' : 'someone');

  test('says what happened from the recipient point of view', () => {
    const summary = (event: string, assignee: typeof ME) =>
      inboxSummary(ACTIVITIES[event]?.(assignee) ?? null, ME, nameOf);
    expect(summary('issue created', ME)).toBe('opened the issue');
    expect(summary('comment added', ME)).toBe('commented');
    expect(summary('assignee changed', ME)).toBe('assigned it to you');
    expect(summary('assignee changed', OTHER)).toBe('assigned it to Grace');
    expect(inboxSummary(null, ME, nameOf)).toBe('updated the issue');
  });

  test('a status change names the statuses as they were called at the time', () => {
    const status = { from: statusRef('Todo'), to: { ...statusRef('Done'), name: 'Shipped' } };
    const change = { kind: 'issue.changed' as const, status, assignee: null, cycle: null };
    expect(inboxSummary({ ...change, milestone: null, dueDate: null }, ME, nameOf)).toBe(
      'changed the status from Todo to Shipped',
    );
  });

  test('cycle changes say which cycle the issue left and joined', () => {
    const change = {
      kind: 'issue.changed' as const,
      status: null,
      assignee: null,
      milestone: null,
      dueDate: null,
    };
    expect(inboxSummary({ ...change, cycle: { from: null, to: 'Cycle 4' } }, ME, nameOf)).toBe(
      'added it to Cycle 4',
    );
    expect(inboxSummary({ ...change, cycle: { from: 'Cycle 3', to: 'Cycle 4' } }, ME, nameOf)).toBe(
      'moved it from Cycle 3 to Cycle 4',
    );
    expect(inboxSummary({ ...change, cycle: { from: 'Cycle 4', to: null } }, ME, nameOf)).toBe(
      'removed it from Cycle 4',
    );
  });

  test('milestone and due date changes say where the issue went and when it is due', () => {
    const change = { kind: 'issue.changed' as const, status: null, assignee: null, cycle: null };
    expect(
      inboxSummary({ ...change, milestone: { from: null, to: 'v1.0' }, dueDate: null }, ME, nameOf),
    ).toBe('added it to milestone v1.0');
    expect(
      inboxSummary(
        {
          ...change,
          milestone: { from: 'v1.0', to: null },
          dueDate: { from: null, to: '2026-12-01' },
        },
        ME,
        nameOf,
      ),
    ).toBe('removed it from milestone v1.0 and set the due date to Dec 1, 2026');
    expect(
      inboxSummary(
        { ...change, milestone: null, dueDate: { from: '2026-12-01', to: null } },
        ME,
        nameOf,
      ),
    ).toBe('removed the due date');
  });
});

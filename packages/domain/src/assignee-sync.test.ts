import { describe, expect, test } from 'bun:test';
import { assigneeFromRemote, localAssignees, normalizeLogins } from './assignee-sync.ts';
import type { UserId } from './ids.ts';
import { merge, type SyncedFields } from './sync.ts';

const alice = '00000000-0000-4000-8000-00000000000a' as UserId;
const bob = '00000000-0000-4000-8000-00000000000b' as UserId;
const members = new Map<string, UserId>([
  ['alice', alice],
  ['bob', bob],
]);

describe('normalizeLogins', () => {
  test('lowercases, removes repeats, and sorts', () => {
    expect(normalizeLogins(['Zed', 'alice', 'ALICE'])).toEqual(['alice', 'zed']);
  });
});

describe('localAssignees', () => {
  test('is the linked login and the unmatched logins', () => {
    expect(localAssignees('Bob', ['carol'])).toEqual(['bob', 'carol']);
  });

  test('is only the unmatched logins when the provider cannot name the assignee', () => {
    expect(localAssignees(null, ['carol'])).toEqual(['carol']);
  });
});

describe('assigneeFromRemote', () => {
  test('the first login linked to a member becomes the assignee and the rest are kept', () => {
    expect(
      assigneeFromRemote({
        remote: ['carol', 'Bob', 'alice'],
        current: null,
        currentLogin: null,
        members,
      }),
    ).toEqual({ assigneeId: alice, unmatched: ['bob', 'carol'] });
  });

  test('the current assignee stays while the provider still names them', () => {
    expect(
      assigneeFromRemote({ remote: ['alice', 'bob'], current: bob, currentLogin: 'bob', members }),
    ).toEqual({ assigneeId: bob, unmatched: ['alice'] });
  });

  test('a login that is not a linked member is never the assignee', () => {
    expect(
      assigneeFromRemote({ remote: ['carol'], current: null, currentLogin: null, members }),
    ).toEqual({ assigneeId: null, unmatched: ['carol'] });
  });

  test('unassigning the Tail assignee on the provider clears it', () => {
    expect(
      assigneeFromRemote({ remote: ['carol'], current: bob, currentLogin: 'bob', members }),
    ).toEqual({ assigneeId: null, unmatched: ['carol'] });
  });

  test('a Tail assignee the provider cannot name stays when no member is named', () => {
    expect(
      assigneeFromRemote({ remote: ['carol'], current: bob, currentLogin: null, members }),
    ).toEqual({ assigneeId: bob, unmatched: ['carol'] });
  });

  test('a member named on the provider replaces a Tail assignee it cannot name', () => {
    expect(
      assigneeFromRemote({ remote: ['alice'], current: bob, currentLogin: null, members }),
    ).toEqual({ assigneeId: alice, unmatched: [] });
  });

  test('round trips exactly: the local side is the provider list again', () => {
    const remotes = [[], ['carol'], ['alice', 'carol'], ['bob', 'alice', 'dave'], ['Alice']];
    for (const remote of remotes) {
      const mapped = assigneeFromRemote({ remote, current: null, currentLogin: null, members });
      const login = [...members].find(([, id]) => id === mapped.assigneeId)?.[0] ?? null;
      expect(localAssignees(login, mapped.unmatched)).toEqual(normalizeLogins(remote));
    }
  });
});

const base: SyncedFields = {
  title: 'Crash',
  body: '',
  state: 'open',
  closeReason: null,
  labels: [],
  milestone: null,
  dueDate: null,
  estimate: null,
  assignees: ['alice'],
  type: 'bug',
};
const earlier = new Date('2026-11-01T10:00:00Z');
const later = new Date('2026-11-01T10:05:00Z');

describe('merging assignees and type', () => {
  test('a provider assignee change is pulled, in sorted lowercase', () => {
    const result = merge(
      base,
      { fields: base, updatedAt: later },
      { fields: { ...base, assignees: ['Carol', 'alice'] }, updatedAt: earlier },
    );
    expect(result.toLocal).toEqual({ assignees: ['alice', 'carol'] });
    expect(result.toRemote).toEqual({});
  });

  test('a Tail type change is pushed even when the provider has no type Tail knows', () => {
    const result = merge(
      base,
      { fields: { ...base, type: 'feedback' }, updatedAt: later },
      { fields: { ...base, type: null }, updatedAt: earlier },
    );
    expect(result.toRemote).toEqual({ type: 'feedback' });
    expect(result.nextBase.type).toBe('feedback');
  });

  test('a provider type Tail does not know is never a change, so it never flip-flops', () => {
    const result = merge(
      { ...base, type: 'feedback' },
      { fields: { ...base, type: 'feedback' }, updatedAt: earlier },
      { fields: { ...base, type: null }, updatedAt: later },
    );
    expect(result).toMatchObject({ toLocal: {}, toRemote: {}, conflicts: [] });
    expect(result.nextBase.type).toBe('feedback');
  });

  test('a base from before assignees and types synced takes Tail values, so only the provider moves', () => {
    const { assignees: _a, type: _t, ...older } = base;
    const result = merge(
      older,
      { fields: { ...base, assignees: [], type: 'task' }, updatedAt: later },
      { fields: { ...base, assignees: ['carol'], type: 'bug' }, updatedAt: earlier },
    );
    expect(result.toLocal).toEqual({ assignees: ['carol'], type: 'bug' });
    expect(result.toRemote).toEqual({});
  });

  test('a provider that carries neither field leaves Tail alone', () => {
    const { assignees: _a, type: _t, ...remote } = base;
    const result = merge(
      base,
      { fields: { ...base, assignees: ['bob'], type: 'task' }, updatedAt: later },
      { fields: remote, updatedAt: earlier },
    );
    expect(result.toRemote).toEqual({});
    expect(result.toLocal).toEqual({});
  });
});

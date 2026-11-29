import { describe, expect, test } from 'bun:test';
import { ISSUE_STATUSES, isClosed } from './issue.ts';
import {
  merge,
  normalizeLabels,
  type SyncedFields,
  type SyncSide,
  statusForSyncState,
  toSyncState,
} from './sync.ts';

const base: SyncedFields = { title: 'Crash', body: 'It crashes', state: 'open', labels: ['bug'] };
const earlier = new Date('2026-11-01T10:00:00Z');
const later = new Date('2026-11-01T10:05:00Z');

function side(fields: Partial<SyncedFields>, updatedAt: Date): SyncSide {
  return { fields: { ...base, ...fields }, updatedAt };
}

describe('merge', () => {
  test('nothing changed on either side is a no-op', () => {
    const result = merge(base, side({}, earlier), side({}, later));
    expect(result).toEqual({ toLocal: {}, toRemote: {}, nextBase: base, conflicts: [] });
  });

  test('a local-only change is pushed to the remote', () => {
    const result = merge(base, side({ title: 'Crash on save' }, later), side({}, earlier));
    expect(result.toRemote).toEqual({ title: 'Crash on save' });
    expect(result.toLocal).toEqual({});
    expect(result.nextBase.title).toBe('Crash on save');
  });

  test('a remote-only change is pulled locally even when the local side is newer', () => {
    const result = merge(base, side({}, later), side({ state: 'closed' }, earlier));
    expect(result.toLocal).toEqual({ state: 'closed' });
    expect(result.toRemote).toEqual({});
    expect(result.conflicts).toEqual([]);
  });

  test('both sides changing a field to the same value is a no-op', () => {
    const result = merge(base, side({ body: 'Same' }, earlier), side({ body: 'Same' }, later));
    expect(result.toLocal).toEqual({});
    expect(result.toRemote).toEqual({});
    expect(result.nextBase.body).toBe('Same');
  });

  test('both sides changing a field differently takes the later side and records the conflict', () => {
    const remoteWins = merge(base, side({ title: 'L' }, earlier), side({ title: 'R' }, later));
    expect(remoteWins.toLocal).toEqual({ title: 'R' });
    expect(remoteWins.toRemote).toEqual({});
    expect(remoteWins.conflicts).toEqual([
      { field: 'title', local: 'L', remote: 'R', winner: 'remote' },
    ]);

    const localWins = merge(base, side({ title: 'L' }, later), side({ title: 'R' }, earlier));
    expect(localWins.toRemote).toEqual({ title: 'L' });
    expect(localWins.toLocal).toEqual({});
    expect(localWins.conflicts[0]?.winner).toBe('local');
  });

  test('Tail wins a conflict when both timestamps are equal', () => {
    const result = merge(base, side({ body: 'L' }, earlier), side({ body: 'R' }, earlier));
    expect(result.toRemote).toEqual({ body: 'L' });
    expect(result.conflicts[0]?.winner).toBe('local');
  });

  test('fields merge independently, so edits to different fields both survive', () => {
    const result = merge(
      base,
      side({ title: 'New title' }, earlier),
      side({ labels: ['bug', 'p1'] }, later),
    );
    expect(result.toRemote).toEqual({ title: 'New title' });
    expect(result.toLocal).toEqual({ labels: ['bug', 'p1'] });
    expect(result.nextBase).toEqual({ ...base, title: 'New title', labels: ['bug', 'p1'] });
  });

  test('labels compare as sets, ignoring order and duplicates', () => {
    const b = { ...base, labels: ['a', 'b'] };
    const result = merge(
      b,
      side({ labels: ['b', 'a', 'a'] }, later),
      side({ labels: ['b', 'a'] }, earlier),
    );
    expect(result.toLocal).toEqual({});
    expect(result.toRemote).toEqual({});
    expect(result.nextBase.labels).toEqual(['a', 'b']);
  });

  test('the webhook echo of a change Tail pushed is a no-op', () => {
    const pushed = merge(base, side({ title: 'Edited in Tail' }, later), side({}, earlier));
    const echo = merge(
      pushed.nextBase,
      side({ title: 'Edited in Tail' }, later),
      side({ title: 'Edited in Tail' }, new Date('2026-11-01T10:06:00Z')),
    );
    expect(echo.toLocal).toEqual({});
    expect(echo.toRemote).toEqual({});
  });

  test('applying the patches makes both sides equal the next base, for every combination', () => {
    const values = ['x', 'y', 'z'] as const;
    for (const b of values) {
      for (const l of values) {
        for (const r of values) {
          for (const [lt, rt] of [
            [earlier, later],
            [later, earlier],
            [earlier, earlier],
          ] as const) {
            const start = { ...base, title: b };
            const local = side({ title: l }, lt);
            const remote = side({ title: r }, rt);
            const result = merge(start, local, remote);
            const newLocal = { ...local.fields, ...result.toLocal };
            const newRemote = { ...remote.fields, ...result.toRemote };
            expect(newLocal).toEqual(result.nextBase);
            expect(newRemote).toEqual(result.nextBase);
            expect(merge(result.nextBase, side(newLocal, lt), side(newRemote, rt))).toEqual({
              toLocal: {},
              toRemote: {},
              nextBase: result.nextBase,
              conflicts: [],
            });
            const conflict = l !== b && r !== b && l !== r;
            expect(result.conflicts.length).toBe(conflict ? 1 : 0);
          }
        }
      }
    }
  });
});

describe('normalizeLabels', () => {
  test('sorts and removes duplicates', () => {
    expect(normalizeLabels(['b', 'a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('status mapping', () => {
  test('closed statuses sync as closed and the rest as open', () => {
    for (const status of ISSUE_STATUSES) {
      expect(toSyncState(status)).toBe(isClosed(status) ? 'closed' : 'open');
    }
  });

  test('closing maps to done unless the issue is already closed', () => {
    expect(statusForSyncState('closed', 'in_progress')).toBe('done');
    expect(statusForSyncState('closed', 'canceled')).toBe('canceled');
    expect(statusForSyncState('closed', 'done')).toBe('done');
  });

  test('reopening maps to todo unless the issue is already open', () => {
    expect(statusForSyncState('open', 'done')).toBe('todo');
    expect(statusForSyncState('open', 'canceled')).toBe('todo');
    expect(statusForSyncState('open', 'in_review')).toBe('in_review');
  });
});

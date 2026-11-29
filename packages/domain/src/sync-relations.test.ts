import { describe, expect, test } from 'bun:test';
import {
  mergeRelations,
  type RelationSyncSide,
  refChanges,
  SyncedRelations,
} from './sync-relations.ts';

const base: SyncedRelations = { parent: 'acme/app#1', blockedBy: ['acme/app#5'] };
const earlier = new Date('2026-11-01T10:00:00Z');
const later = new Date('2026-11-01T10:05:00Z');

const side = (relations: Partial<SyncedRelations>, updatedAt: Date): RelationSyncSide => ({
  relations,
  updatedAt,
});

describe('mergeRelations', () => {
  test('a base saved before relations synced reads as no parent and no blockers', () => {
    expect(SyncedRelations.parse({ title: 'Old base', labels: [] })).toEqual({
      parent: null,
      blockedBy: [],
    });
  });

  test('a parent set in Tail is pushed, and one set on the provider is pulled', () => {
    const pushed = mergeRelations(
      base,
      side({ ...base, parent: 'acme/app#2' }, earlier),
      side(base, later),
    );
    expect(pushed.toRemote).toEqual({ parent: 'acme/app#2' });
    expect(pushed.toLocal).toEqual({});

    const pulled = mergeRelations(
      base,
      side(base, later),
      side({ ...base, parent: 'acme/app#3' }, earlier),
    );
    expect(pulled.toLocal).toEqual({ parent: 'acme/app#3' });
    expect(pulled.nextBase.parent).toBe('acme/app#3');
  });

  test('removing a parent on one side removes it on the other', () => {
    const result = mergeRelations(
      base,
      side({ ...base, parent: null }, earlier),
      side(base, later),
    );
    expect(result.toRemote).toEqual({ parent: null });
  });

  test('blockers compare as sets, so order and case are not changes', () => {
    const b = { parent: null, blockedBy: ['acme/app#5', 'acme/lib#2'] };
    const result = mergeRelations(
      b,
      side({ blockedBy: ['Acme/Lib#2', 'acme/app#5'] }, later),
      side({ blockedBy: ['acme/lib#2', 'acme/app#5', 'acme/app#5'] }, earlier),
    );
    expect(result.toLocal).toEqual({});
    expect(result.toRemote).toEqual({});
  });

  test('a blocker added on each side merges as a conflict the later side wins', () => {
    const result = mergeRelations(
      base,
      side({ blockedBy: ['acme/app#5', 'acme/app#6'] }, earlier),
      side({ blockedBy: ['acme/app#5', 'acme/app#7'] }, later),
    );
    expect(result.toLocal).toEqual({ blockedBy: ['acme/app#5', 'acme/app#7'] });
    expect(result.conflicts).toEqual([
      {
        field: 'blockedBy',
        local: ['acme/app#5', 'acme/app#6'],
        remote: ['acme/app#5', 'acme/app#7'],
        winner: 'remote',
      },
    ]);
  });

  test('a relation a side did not read counts as unchanged, so nothing is undone', () => {
    const result = mergeRelations(
      base,
      side({ parent: 'acme/app#2', blockedBy: [] }, later),
      side({}, earlier),
    );
    expect(result.toRemote).toEqual({ parent: 'acme/app#2', blockedBy: [] });
    expect(result.toLocal).toEqual({});

    const unsupported = mergeRelations(base, side({}, later), side({ parent: null }, earlier));
    expect(unsupported.toLocal).toEqual({ parent: null });
    expect(unsupported.toRemote).toEqual({});
  });

  test('the webhook echo of a relation Tail pushed is a no-op', () => {
    const pushed = mergeRelations(
      base,
      side({ ...base, blockedBy: ['acme/app#5', 'acme/app#9'] }, later),
      side(base, earlier),
    );
    const echo = mergeRelations(
      pushed.nextBase,
      side(pushed.nextBase, later),
      side(pushed.nextBase, new Date('2026-11-01T10:06:00Z')),
    );
    expect(echo.toLocal).toEqual({});
    expect(echo.toRemote).toEqual({});
  });

  test('applying the patches makes both sides equal the next base, for every parent combination', () => {
    const values = [null, 'a/b#1', 'a/b#2'] as const;
    for (const b of values) {
      for (const l of values) {
        for (const r of values) {
          for (const [lt, rt] of [
            [earlier, later],
            [later, earlier],
          ] as const) {
            const start = { parent: b, blockedBy: [] };
            const result = mergeRelations(
              start,
              side({ parent: l, blockedBy: [] }, lt),
              side({ parent: r, blockedBy: [] }, rt),
            );
            expect({ parent: l, blockedBy: [], ...result.toLocal }).toEqual(result.nextBase);
            expect({ parent: r, blockedBy: [], ...result.toRemote }).toEqual(result.nextBase);
            const conflict = l !== b && r !== b && l !== r;
            expect(result.conflicts.length).toBe(conflict ? 1 : 0);
          }
        }
      }
    }
  });
});

describe('refChanges', () => {
  test('adds what is missing and removes only what was there', () => {
    expect(refChanges(['a/b#1', 'a/b#2'], ['a/b#2', 'a/b#3'])).toEqual({
      add: ['a/b#3'],
      remove: ['a/b#1'],
    });
  });
});

import { describe, expect, test } from 'bun:test';
import {
  isSetParentKey,
  type KeyInput,
  matchShortcut,
  SHORTCUT_GROUPS,
  SHORTCUTS,
} from './shortcuts.ts';

const key = (k: string, extra: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  target: { tagName: 'BODY' },
  ...extra,
});

describe('keyboard shortcuts', () => {
  test('single keys run their action', () => {
    expect(matchShortcut(key('c'), null).action).toBe('new-issue');
    expect(matchShortcut(key('C'), null).action).toBe('new-issue');
    expect(matchShortcut(key('/'), null).action).toBe('search');
    expect(matchShortcut(key('?'), null).action).toBe('help');
  });

  test('g then a letter navigates, and a stray key clears the prefix', () => {
    const first = matchShortcut(key('g'), null);
    expect(first).toEqual({ action: null, pending: 'g' });
    expect(matchShortcut(key('b'), first.pending).action).toBe('board');
    expect(matchShortcut(key('n'), 'g').action).toBe('inbox');
    expect(matchShortcut(key('m'), 'g').action).toBe('my-issues');
    expect(matchShortcut(key('x'), 'g')).toEqual({ action: null, pending: null });
  });

  test('typing in a field or using a modifier never triggers a shortcut', () => {
    expect(matchShortcut(key('c', { target: { tagName: 'INPUT' } }), null).action).toBeNull();
    expect(matchShortcut(key('c', { target: { tagName: 'TEXTAREA' } }), null).action).toBeNull();
    expect(
      matchShortcut(key('c', { target: { isContentEditable: true } }), null).action,
    ).toBeNull();
    expect(matchShortcut(key('c', { metaKey: true }), null).action).toBeNull();
    expect(
      matchShortcut(key('c', { target: { tagName: 'DIV', closest: () => ({}) } }), null).action,
    ).toBeNull();
  });

  test('Shift+P sets the parent on an issue page, but not while typing', () => {
    expect(isSetParentKey({ ...key('P'), shiftKey: true })).toBe(true);
    expect(isSetParentKey({ ...key('p'), shiftKey: false })).toBe(false);
    expect(isSetParentKey({ ...key('P', { target: { tagName: 'INPUT' } }), shiftKey: true })).toBe(
      false,
    );
    expect(isSetParentKey({ ...key('P', { metaKey: true }), shiftKey: true })).toBe(false);
    expect(matchShortcut(key('P'), null).action).toBeNull();
  });

  test('the dialog groups every shortcut once under a plain heading', () => {
    expect(SHORTCUT_GROUPS.map((g) => g.title)).toEqual([
      'General',
      'Go to',
      'Issue list',
      'Issue page',
      'Board',
      'Inbox',
    ]);
    const listed = SHORTCUT_GROUPS.flatMap((g) => g.shortcuts);
    for (const shortcut of SHORTCUTS) {
      expect(listed.filter((s) => s.keys.join(' ') === shortcut.keys.join(' '))).toHaveLength(1);
    }
    expect(SHORTCUT_GROUPS[1]?.shortcuts.every((s) => s.keys[0] === 'g')).toBe(true);
    for (const group of SHORTCUT_GROUPS) {
      const labels = group.shortcuts.map((s) => s.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });
});

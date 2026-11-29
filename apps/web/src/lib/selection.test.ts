import { describe, expect, test } from 'bun:test';
import {
  bulkTarget,
  EMPTY_SELECTION,
  extendTo,
  keepLoaded,
  selectAllMatching,
  selectedCount,
  selectLoaded,
  toggleOne,
} from './selection.ts';

const ORDER = ['a', 'b', 'c', 'd', 'e', 'f'];
const ids = (s: { ids: ReadonlySet<string> }) => [...s.ids].sort();

describe('issue selection', () => {
  test('toggling a row adds or removes it and makes it the range anchor', () => {
    const one = toggleOne(EMPTY_SELECTION, 'b');
    expect([ids(one), one.anchor]).toEqual([['b'], 'b']);
    expect(ids(toggleOne(one, 'b'))).toEqual([]);
  });

  test('a shift range selects from the anchor to the row, either direction, keeping others', () => {
    const start = toggleOne(toggleOne(EMPTY_SELECTION, 'f'), 'b');
    expect(ids(extendTo(start, ORDER, 'e'))).toEqual(['b', 'c', 'd', 'e', 'f']);
    const back = toggleOne(EMPTY_SELECTION, 'd');
    expect(ids(extendTo(back, ORDER, 'a'))).toEqual(['a', 'b', 'c', 'd']);
  });

  test('a range with no anchor toggles the one row', () => {
    expect(ids(extendTo(EMPTY_SELECTION, ORDER, 'c'))).toEqual(['c']);
  });

  test('select all loaded, then all matching, which targets the query', () => {
    const loaded = selectLoaded(ORDER);
    expect([selectedCount(loaded, 40), bulkTarget(loaded, '?q=x')]).toEqual([6, { ids: ORDER }]);
    const all = selectAllMatching(ORDER);
    expect([selectedCount(all, 40), bulkTarget(all, '?q=x&view=1')]).toEqual([
      40,
      { query: 'q=x&view=1' },
    ]);
    expect(toggleOne(all, 'a').allMatching).toBe(false);
  });

  test('rows that left the page leave the selection', () => {
    const sel = toggleOne(selectLoaded(['a', 'b', 'c']), 'c');
    expect(ids(keepLoaded(sel, ['a', 'c']))).toEqual(['a']);
    expect(keepLoaded(sel, ['a', 'b'])).toBe(sel);
  });
});

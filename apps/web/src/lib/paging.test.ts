import { describe, expect, test } from 'bun:test';
import { appendPage, parseCursor, totalCount } from './paging.ts';

describe('paging', () => {
  test('a page goes after the shown items and skips ones already shown', () => {
    const shown = [{ id: 'a' }, { id: 'b' }];
    expect(appendPage(shown, [{ id: 'b' }, { id: 'c' }]).map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(appendPage([], [{ id: 'a' }])).toEqual([{ id: 'a' }]);
  });

  test('a cursor is a positive issue number', () => {
    expect(parseCursor('251')).toBe(251);
    for (const bad of ['', '0', '-3', '1.5', '07', 'abc', '99999999999']) {
      expect(parseCursor(bad)).toBeNull();
    }
  });

  test('the total adds every status', () => {
    expect(totalCount({ todo: 2, done: 3, backlog: 0 })).toBe(5);
    expect(totalCount({})).toBe(0);
  });
});

import { describe, expect, test } from 'bun:test';
import { canonicalQuery, viewModified, viewQuery, viewSearch } from './views.ts';

describe('viewQuery', () => {
  test('keeps parameters the filters do not own, and drops the active-view marker', () => {
    expect(viewQuery('?priority=high&sprint=next&view=abc')).toEqual({
      ok: true,
      query: 'priority=high&sprint=next',
    });
  });

  test('refuses a value the filter parser would silently drop', () => {
    expect(viewQuery('priority=high,huge')).toEqual({
      ok: false,
      problems: ['priority: "huge" is not one of none, low, medium, high, urgent.'],
    });
  });

  test('refuses a query longer than a view may hold', () => {
    const result = viewQuery(`q=x&sprint=${'a'.repeat(2100)}`);
    expect(result.ok).toBe(false);
  });
});

describe('viewModified', () => {
  test('the same filters in another order or spelling are not a modification', () => {
    expect(
      viewModified(
        'priority=high,urgent&type=bug',
        '?type=bug&priority=high&priority=urgent&view=x',
      ),
    ).toBe(false);
    expect(viewModified('sprint=next&q=x', 'q=x&sprint=next')).toBe(false);
  });

  test('a changed filter, or a changed unknown parameter, is a modification', () => {
    expect(viewModified('priority=high', 'priority=urgent')).toBe(true);
    expect(viewModified('sprint=next', 'sprint=later')).toBe(true);
  });

  test('canonical form puts known filters first, then other parameters sorted', () => {
    expect(canonicalQuery('zeta=1&q=x&alpha=2&state=all')).toBe('state=all&q=x&alpha=2&zeta=1');
  });
});

test('viewSearch opens a view with its query and the view marker', () => {
  expect(viewSearch({ id: 'v1', query: 'priority=high' })).toBe('?priority=high&view=v1');
});

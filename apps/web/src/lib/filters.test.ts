import { describe, expect, test } from 'bun:test';
import {
  activeFilterCount,
  EMPTY_FILTERS,
  filtersToSearch,
  parseFilters,
  toggle,
  toListInput,
} from './filters.ts';

const USER = '0190f5a0-0000-7000-8000-000000000001';

describe('issue filters', () => {
  test('round-trip through the URL', () => {
    const filters = {
      ...EMPTY_FILTERS,
      status: ['todo' as const, 'in_progress' as const],
      priority: ['urgent' as const],
      assignee: USER,
      label: 'ui',
      q: 'crash on save',
    };
    const search = filtersToSearch(filters);
    expect(search).toBe(
      `?status=todo%2Cin_progress&priority=urgent&assignee=${USER}&label=ui&q=crash+on+save`,
    );
    expect(parseFilters(new URLSearchParams(search))).toEqual(filters);
  });

  test('no filters means an empty search string', () => {
    expect(filtersToSearch(EMPTY_FILTERS)).toBe('');
    expect(parseFilters(new URLSearchParams())).toEqual(EMPTY_FILTERS);
  });

  test('invalid values are dropped instead of failing the page', () => {
    const filters = parseFilters(
      new URLSearchParams('status=todo,bogus&type=bug&type=bug&priority=9&assignee=bob'),
    );
    expect(filters.status).toEqual(['todo']);
    expect(filters.type).toEqual(['bug']);
    expect(filters.priority).toEqual([]);
    expect(filters.assignee).toBeNull();
  });

  test('unassigned maps to a null assignee in the service input', () => {
    expect(toListInput({ ...EMPTY_FILTERS, assignee: 'none' })).toEqual({
      state: 'open',
      assigneeId: null,
    });
  });

  test('open issues by default; a status filter replaces the open or closed state', () => {
    expect(toListInput(EMPTY_FILTERS)).toEqual({ state: 'open' });
    expect(toListInput({ ...EMPTY_FILTERS, state: 'all' })).toEqual({});
    expect(toListInput({ ...EMPTY_FILTERS, state: 'closed', status: ['todo'] })).toEqual({
      status: ['todo'],
    });
    expect(parseFilters(new URLSearchParams('state=closed')).state).toBe('closed');
    expect(parseFilters(new URLSearchParams('state=bogus')).state).toBe('open');
  });

  test('counts active filters and toggles values', () => {
    expect(activeFilterCount({ ...EMPTY_FILTERS, status: ['todo', 'done'], q: 'x' })).toBe(3);
    expect(toggle(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggle(['a'], 'b')).toEqual(['a', 'b']);
  });
});

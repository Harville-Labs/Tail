import { describe, expect, test } from 'bun:test';
import { StatusId } from './ids.ts';
import {
  activeFilterCount,
  EMPTY_FILTERS,
  filterProblems,
  filtersToSearch,
  parseFilters,
  toListInput,
} from './issue-query.ts';

const USER = '0190f5a0-0000-7000-8000-000000000001';
const TODO = StatusId.parse('0190f5a0-0000-7000-8000-0000000000b1');
const DOING = StatusId.parse('0190f5a0-0000-7000-8000-0000000000b2');

describe('issue filters', () => {
  test('round-trip through the URL', () => {
    const filters = {
      ...EMPTY_FILTERS,
      status: [TODO, DOING],
      priority: ['urgent' as const],
      assignee: USER,
      label: 'ui',
      q: 'crash on save',
    };
    const search = filtersToSearch(filters);
    expect(search).toBe(
      `?status=${TODO}%2C${DOING}&priority=urgent&assignee=${USER}&label=ui&q=crash+on+save`,
    );
    expect(parseFilters(new URLSearchParams(search))).toEqual(filters);
  });

  test('no filters means an empty search string', () => {
    expect(filtersToSearch(EMPTY_FILTERS)).toBe('');
    expect(parseFilters(new URLSearchParams())).toEqual(EMPTY_FILTERS);
  });

  test('invalid values are dropped instead of failing the page', () => {
    const filters = parseFilters(
      new URLSearchParams(`status=${TODO},todo&type=bug&type=bug&priority=9&assignee=bob`),
    );
    expect(filters.status).toEqual([TODO]);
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
    expect(toListInput({ ...EMPTY_FILTERS, state: 'closed', status: [TODO] })).toEqual({
      status: [TODO],
    });
    expect(parseFilters(new URLSearchParams('state=closed')).state).toBe('closed');
    expect(parseFilters(new URLSearchParams('state=bogus')).state).toBe('open');
  });

  test('milestone, due date, and due-date sort round-trip through the URL', () => {
    const filters = {
      ...EMPTY_FILTERS,
      milestone: 'v1.0, beta',
      due: 'overdue' as const,
      sort: 'due' as const,
    };
    const search = filtersToSearch(filters);
    expect(search).toBe('?milestone=v1.0%2C+beta&due=overdue&sort=due');
    expect(parseFilters(new URLSearchParams(search))).toEqual(filters);
    expect(activeFilterCount(filters)).toBe(2);
    expect(toListInput(filters)).toEqual({
      state: 'open',
      milestone: 'v1.0, beta',
      due: 'overdue',
      sort: 'due',
    });
  });

  test('a milestone of none asks for issues without one; unknown due and sort values drop', () => {
    const filters = parseFilters(new URLSearchParams('milestone=none&due=later&sort=title'));
    expect([filters.milestone, filters.due, filters.sort]).toEqual(['none', null, 'number']);
    expect(toListInput(filters)).toEqual({ state: 'open', milestone: null });
  });

  test('the current cycle stays a word in the URL, so the link follows each new cycle', () => {
    const current = { ...EMPTY_FILTERS, cycle: 'current' as const };
    expect(filtersToSearch(current)).toBe('?cycle=current');
    expect(parseFilters(new URLSearchParams('cycle=current'))).toEqual(current);
    expect(toListInput(current)).toEqual({ state: 'open', cycle: 'current' });
    expect(activeFilterCount(current)).toBe(1);
  });

  test('a cycle number or none round-trips; anything else drops', () => {
    expect(parseFilters(new URLSearchParams('cycle=12')).cycle).toBe(12);
    expect(filtersToSearch({ ...EMPTY_FILTERS, cycle: 12 })).toBe('?cycle=12');
    expect(toListInput({ ...EMPTY_FILTERS, cycle: 'none' })).toEqual({
      state: 'open',
      cycle: null,
    });
    expect(parseFilters(new URLSearchParams('cycle=next')).cycle).toBeNull();
    expect(parseFilters(new URLSearchParams('cycle=0')).cycle).toBeNull();
  });

  test('counts active filters', () => {
    expect(activeFilterCount({ ...EMPTY_FILTERS, status: [TODO, DOING], q: 'x' })).toBe(3);
  });

  test('hierarchy filters round-trip and become the service flags', () => {
    const filters = { ...EMPTY_FILTERS, shape: ['epic' as const, 'blocked' as const] };
    expect(filtersToSearch(filters)).toBe('?is=epic%2Cblocked');
    expect(parseFilters(new URLSearchParams('is=epic,blocked,cousin'))).toEqual(filters);
    expect(toListInput({ ...filters, shape: ['sub-issue', 'epic', 'blocked'] })).toEqual({
      state: 'open',
      hasParent: true,
      epic: true,
      blocked: true,
    });
    expect(activeFilterCount(filters)).toBe(2);
  });

  test('parameters the filters do not own carry over, after the filters', () => {
    const keep = new URLSearchParams('sprint=next&priority=low&view=abc');
    expect(filtersToSearch({ ...EMPTY_FILTERS, priority: ['urgent'] }, keep)).toBe(
      '?priority=urgent&sprint=next&view=abc',
    );
  });
});

describe('filterProblems', () => {
  test('a valid query has no problems', () => {
    const query = `state=all&status=${TODO}&priority=high,urgent&assignee=none&due=soon&is=epic&sort=due&q=x`;
    expect(filterProblems(new URLSearchParams(query))).toEqual([]);
  });

  test('names each value parseFilters would drop', () => {
    expect(
      filterProblems(
        new URLSearchParams('priority=high,huge&state=closed2&assignee=bob&is=cousin'),
      ),
    ).toEqual([
      'state: "closed2" is not one of open, closed, all.',
      'priority: "huge" is not one of none, low, medium, high, urgent.',
      'assignee: "bob" is not "none" or a user id.',
      'is: "cousin" is not one of sub-issue, epic, blocked.',
    ]);
    expect(filterProblems(new URLSearchParams('cycle=next'))).toEqual([
      'cycle: "next" is not "current", "none", or a cycle number.',
    ]);
  });

  test('unknown parameters are kept and never checked, so other versions interoperate', () => {
    expect(filterProblems(new URLSearchParams('sprint=whatever&future=1'))).toEqual([]);
    expect(parseFilters(new URLSearchParams('sprint=whatever'))).toEqual(EMPTY_FILTERS);
  });
});

import { describe, expect, test } from 'bun:test';
import { backTarget, isListPage } from './back-to-list.ts';

describe('back to the list from an issue', () => {
  test('returns to the filtered list you came from, query included', () => {
    expect(backTarget('/projects/WEB?status=todo&q=crash', 'WEB')).toEqual({
      href: '/projects/WEB?status=todo&q=crash',
      label: 'Issues',
    });
  });

  test('names the board, triage, a milestone, a cycle, My issues, and the inbox', () => {
    expect(backTarget('/projects/WEB/board', 'WEB').label).toBe('Board');
    expect(backTarget('/projects/WEB/triage', 'WEB').label).toBe('Triage');
    expect(backTarget('/projects/WEB/milestones/0193', 'WEB').label).toBe('Milestone');
    expect(backTarget('/projects/WEB/cycles/4', 'WEB').label).toBe('Cycle');
    expect(backTarget('/my-issues/reported', 'WEB').label).toBe('My issues');
    expect(backTarget('/inbox', 'WEB').label).toBe('Inbox');
  });

  test("falls back to the issue's own list without a remembered page or from another project", () => {
    const fallback = { href: '/projects/WEB', label: 'Issues' };
    expect(backTarget(null, 'WEB')).toEqual(fallback);
    expect(backTarget('/projects/API/board', 'WEB')).toEqual(fallback);
    expect(backTarget('/projects/WEB/issues/3', 'WEB')).toEqual(fallback);
    expect(backTarget('https://elsewhere.example/projects/WEB', 'WEB')).toEqual(fallback);
    expect(backTarget('/settings/tokens', 'WEB')).toEqual(fallback);
  });

  test('issue pages and settings are not list pages', () => {
    expect(isListPage('/projects/WEB')).toBe(true);
    expect(isListPage('/projects/WEB/issues/12')).toBe(false);
    expect(isListPage('/projects/WEB/settings')).toBe(false);
  });
});

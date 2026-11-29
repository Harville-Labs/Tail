import { describe, expect, test } from 'bun:test';
import { groupByIssue, type InboxEntry, inboxCommand } from './inbox.ts';

const issue = (id: string) => ({ id, key: `T-${id}`, title: `Issue ${id}`, projectName: 'Tail' });

function entry(id: string, issueId: string, minute: number, read = false): InboxEntry {
  return {
    id,
    reason: 'mentioned',
    readAt: read ? new Date(0) : null,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
    actor: 'Ada',
    summary: 'commented',
    issue: issue(issueId),
  };
}

describe('inbox grouping', () => {
  test('groups entries per issue, newest issue first, and counts unread', () => {
    const groups = groupByIssue([
      entry('e4', 'b', 4),
      entry('e3', 'a', 3, true),
      entry('e2', 'b', 2, true),
      entry('e1', 'a', 1),
    ]);
    expect(groups.map((g) => [g.issue.id, g.entries.map((e) => e.id), g.unread])).toEqual([
      ['b', ['e4', 'e2'], 1],
      ['a', ['e3', 'e1'], 1],
    ]);
  });
});

describe('inbox keys', () => {
  const key = (k: string, extra: { shiftKey?: boolean; tagName?: string } = {}) =>
    inboxCommand({
      key: k,
      shiftKey: extra.shiftKey ?? false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: { tagName: extra.tagName ?? 'BODY' },
    });

  test('j, k, Enter, e, and Shift+I map to their commands', () => {
    expect(['j', 'k', 'Enter', 'e'].map((k) => key(k))).toEqual([
      'next',
      'previous',
      'open',
      'archive',
    ]);
    expect(key('I', { shiftKey: true })).toBe('read-all');
    expect(key('i')).toBeNull();
    expect(key('E', { shiftKey: true })).toBeNull();
  });

  test('typing in a field never runs an inbox command', () => {
    expect(key('j', { tagName: 'INPUT' })).toBeNull();
  });
});

import { describe, expect, test } from 'bun:test';
import { formatIssueKey, ISSUE_STATUSES, isClosed, ProjectKey, parseIssueKey } from './issue.ts';

describe('isClosed', () => {
  test('only done and canceled are closed', () => {
    const closed = ISSUE_STATUSES.filter(isClosed);
    expect(closed).toEqual(['done', 'canceled']);
  });
});

describe('ProjectKey', () => {
  test('accepts 2 to 10 uppercase letters', () => {
    expect(ProjectKey.safeParse('TA').success).toBe(true);
    expect(ProjectKey.safeParse('ABCDEFGHIJ').success).toBe(true);
  });

  test('rejects lowercase, digits, and the wrong length', () => {
    for (const key of ['T', 'ABCDEFGHIJK', 'tail', 'TA1L', 'TA-IL', '']) {
      expect(ProjectKey.safeParse(key).success).toBe(false);
    }
  });
});

describe('parseIssueKey', () => {
  test('splits a key into project key and number and formats it back', () => {
    const key = parseIssueKey('TAIL-42');
    expect(key).toEqual({ projectKey: ProjectKey.parse('TAIL'), number: 42 });
    if (key) expect(formatIssueKey(key)).toBe('TAIL-42');
  });

  test('rejects malformed keys', () => {
    for (const text of ['TAIL', 'TAIL-', 'TAIL-0', 'TAIL-01', 'tail-1', 'TAIL-1x', 'T-1']) {
      expect(parseIssueKey(text)).toBeNull();
    }
  });
});

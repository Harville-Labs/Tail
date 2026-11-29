import { describe, expect, test } from 'bun:test';
import { changeKeys, parseChange, reconnectDelay } from './live.ts';

describe('live updates in the browser', () => {
  test('reconnects after 0.5 to 1 s, doubling up to a 15 to 30 s ceiling', () => {
    expect(reconnectDelay(0, 0)).toBe(500);
    expect(reconnectDelay(0, 1)).toBe(1000);
    expect(reconnectDelay(3, 1)).toBe(8000);
    expect(reconnectDelay(10, 0)).toBe(15_000);
    expect(reconnectDelay(10, 1)).toBe(30_000);
  });

  test('a change invalidates its project lists and its issue page', () => {
    const change = parseChange('{"projectId":"p1","issueId":"i1"}');
    expect(change).toEqual({ projectId: 'p1', issueId: 'i1' });
    expect(change && changeKeys(change)).toEqual(['tail:project:p1', 'tail:issue:i1']);
  });

  test('a status change refreshes the project pages and its statuses', () => {
    const change = parseChange('{"projectId":"p1","issueId":null}');
    expect(change && changeKeys(change)).toEqual(['tail:project:p1', 'tail:statuses:p1']);
  });

  test('a bulk action refreshes the project pages and each issue page it names', () => {
    const change = parseChange('{"projectId":"p1","issueId":null,"issueIds":["i1","i2"]}');
    expect(change && changeKeys(change)).toEqual([
      'tail:project:p1',
      'tail:issue:i1',
      'tail:issue:i2',
    ]);
  });

  test('ignores an event that is not a change', () => {
    expect(parseChange('not json')).toBeNull();
    expect(parseChange('{"projectId":"p1"}')).toBeNull();
  });
});

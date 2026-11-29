import { describe, expect, test } from 'bun:test';
import { dueBadge, localToday } from './planning.ts';

describe('planning display', () => {
  test('today is the local calendar date, zero padded', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  test('an open issue past its date is overdue and one within three days is due soon', () => {
    expect(dueBadge('2026-11-28', false, '2026-11-29')).toEqual({
      text: 'Overdue · Nov 28, 2026',
      state: 'overdue',
    });
    expect(dueBadge('2026-12-02', false, '2026-11-29')).toEqual({
      text: 'Due Dec 2, 2026',
      state: 'soon',
    });
    expect(dueBadge('2026-12-20', false, '2026-11-29')).toEqual({
      text: 'Dec 20, 2026',
      state: null,
    });
  });

  test('a closed issue is never overdue', () => {
    expect(dueBadge('2026-11-01', true, '2026-11-29').state).toBeNull();
  });
});

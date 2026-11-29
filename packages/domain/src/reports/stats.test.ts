import { describe, expect, test } from 'bun:test';
import { resolveRange } from './params.ts';
import {
  dayOf,
  daysBetween,
  durationDays,
  endOfDay,
  histogram,
  median,
  percentile,
  startOfDay,
  weekOf,
  weeksBetween,
} from './stats.ts';

describe('percentile', () => {
  test('is null for no values and the value itself for one', () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([4], 0.85)).toBe(4);
  });
  test('interpolates between the nearest ranks, whatever the input order', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.85)).toBe(8.65);
    expect(percentile([10, 20], 0.85)).toBe(18.5);
  });
  test('0 and 1 are the minimum and maximum, and out-of-range p clamps', () => {
    expect(percentile([5, 1, 9], 0)).toBe(1);
    expect(percentile([5, 1, 9], 1)).toBe(9);
    expect(percentile([5, 1, 9], 2)).toBe(9);
    expect(percentile([5, 1, 9], -1)).toBe(1);
  });
  test('rounds to two decimals', () => {
    expect(median([1, 1.333])).toBe(1.17);
  });
});

describe('UTC calendar helpers', () => {
  test('days run from midnight to the last millisecond in UTC', () => {
    expect(startOfDay('2026-11-02')).toBe(Date.parse('2026-11-02T00:00:00Z'));
    expect(endOfDay('2026-11-02')).toBe(Date.parse('2026-11-03T00:00:00Z') - 1);
    expect(dayOf(Date.parse('2026-11-02T23:59:59.999Z'))).toBe('2026-11-02');
    expect(dayOf(Date.parse('2026-11-03T00:00:00Z'))).toBe('2026-11-03');
  });

  test('weeks start on Monday in UTC', () => {
    expect(weekOf('2026-11-02')).toBe('2026-11-02');
    expect(weekOf('2026-11-08')).toBe('2026-11-02');
    expect(weekOf('2026-11-09')).toBe('2026-11-09');
    expect(weekOf('2027-01-01')).toBe('2026-12-28');
  });

  test('ranges list every day, and every week that overlaps them', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(daysBetween('2026-11-02', '2026-11-01')).toEqual([]);
    expect(weeksBetween('2026-11-04', '2026-11-16')).toEqual([
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
    ]);
  });

  test('durations are fractional days', () => {
    expect(durationDays(0, 86_400_000 * 1.5)).toBe(1.5);
    expect(durationDays(0, 3_600_000)).toBe(0.04);
  });
});

describe('histogram', () => {
  test('puts each duration in the bucket whose lower bound it reaches', () => {
    const counts = histogram([0, 0.99, 1, 2.5, 4.99, 5, 12, 20.9, 21, 34, 400]).map(
      (b) => `${b.bucket}: ${b.count}`,
    );
    expect(counts).toEqual([
      'Under 1 day: 2',
      '1–2 days: 1',
      '2–3 days: 1',
      '3–5 days: 1',
      '5–8 days: 1',
      '8–13 days: 1',
      '13–21 days: 1',
      '21–34 days: 1',
      '34 days or more: 2',
    ]);
  });
});

describe('resolveRange', () => {
  const today = '2026-11-25';
  test('defaults to the current week and the 11 before it', () => {
    expect(resolveRange({}, today)).toEqual({ from: '2026-09-07', to: today });
  });
  test('defaults from to 12 weeks before an explicit to', () => {
    expect(resolveRange({ to: '2026-10-04' }, today)).toEqual({
      from: '2026-07-13',
      to: '2026-10-04',
    });
  });
  test('keeps an explicit range', () => {
    expect(resolveRange({ from: '2026-11-01', to: '2026-11-01' }, today)).toEqual({
      from: '2026-11-01',
      to: '2026-11-01',
    });
  });
  test('refuses a backwards range and one longer than 366 days', () => {
    expect(resolveRange({ from: '2026-11-02', to: '2026-11-01' }, today)).toEqual({
      problem: '`from` must be on or before `to`.',
    });
    expect(resolveRange({ from: '2025-11-25', to: '2026-11-25' }, today)).toHaveProperty('from');
    expect(resolveRange({ from: '2025-11-24', to: '2026-11-25' }, today)).toHaveProperty('problem');
  });
});

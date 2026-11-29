import { describe, expect, test } from 'bun:test';
import { stepIndex } from './chart-keys.svelte.ts';
import {
  csvFilename,
  formatDay,
  formatDays,
  reportSearch,
  spacedTicks,
  wholeTicks,
} from './reports.ts';

describe('reportSearch', () => {
  const current = new URLSearchParams('from=2026-11-02&type=bug&page=3&unit=points');

  test('keeps report keys, drops the rest, and applies changes', () => {
    expect(reportSearch(current)).toBe('?from=2026-11-02&type=bug&unit=points');
    expect(reportSearch(current, { unit: 'issues', view: 'burnup' })).toBe(
      '?from=2026-11-02&type=bug&unit=issues&view=burnup',
    );
  });

  test('a null or empty change removes the key, and nothing left is an empty string', () => {
    expect(reportSearch(current, { from: null, type: '', unit: null })).toBe('');
  });
});

describe('formatting', () => {
  test('days read in UTC, and durations read as days', () => {
    expect(formatDay('2026-11-02')).toBe('Nov 2');
    expect(formatDay(new Date('2026-11-02T23:30:00Z'))).toBe('Nov 2');
    expect(formatDays(1)).toBe('1 day');
    expect(formatDays(2.46)).toBe('2.5 days');
    expect(formatDays(null)).toBe('–');
  });

  test('CSV file names slug the chart title', () => {
    expect(csvFilename('TAIL', 'cycle-time', 'Median and 85th percentile by week')).toBe(
      'TAIL-cycle-time-median-and-85th-percentile-by-week.csv',
    );
  });
});

describe('stepIndex', () => {
  test('arrows move one point and stop at the ends; Home and End jump', () => {
    expect(stepIndex('ArrowRight', 2, 5)).toBe(3);
    expect(stepIndex('ArrowRight', 4, 5)).toBe(4);
    expect(stepIndex('ArrowLeft', 0, 5)).toBe(0);
    expect(stepIndex('ArrowLeft', null, 5)).toBe(4);
    expect(stepIndex('Home', 3, 5)).toBe(0);
    expect(stepIndex('End', 0, 5)).toBe(4);
  });

  test('other keys and empty charts do nothing', () => {
    expect(stepIndex('a', 1, 5)).toBeNull();
    expect(stepIndex('ArrowRight', null, 0)).toBeNull();
  });
});

describe('spacedTicks', () => {
  test('keeps every value up to the limit, then every nth from the first', () => {
    expect(spacedTicks([1, 2, 3], 8)).toEqual([1, 2, 3]);
    expect(spacedTicks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4)).toEqual([1, 4, 7, 10]);
    expect(spacedTicks([], 4)).toEqual([]);
  });
});

describe('wholeTicks', () => {
  test('drops fractional ticks from a count axis', () => {
    expect(wholeTicks({ ticks: () => [0, 0.5, 1, 1.5, 2] })).toEqual([0, 1, 2]);
  });
});

import { describe, expect, test } from 'bun:test';
import { chipSummary, filterOptions, matchRuns, stepIndex } from './option-search.ts';

const labels = ['bug', 'needs-repro', 'ui', 'good-first-issue', 'Debugging', 'api'].map(
  (label) => ({
    label,
  }),
);

describe('filterOptions', () => {
  test('an empty query keeps every option in order', () => {
    expect(filterOptions(labels, '  ')).toEqual(labels);
  });

  test('matches ignoring case and accents', () => {
    const options = [{ label: 'Café' }, { label: 'Tea' }];
    expect(filterOptions(options, 'cafe')).toEqual([{ label: 'Café' }]);
  });

  test('ranks a label that starts with the query before one that only contains it', () => {
    expect(filterOptions(labels, 'bug').map((o) => o.label)).toEqual(['bug', 'Debugging']);
  });

  test('ranks a word start before a mid-word match', () => {
    const found = filterOptions(labels, 'rep').map((o) => o.label);
    expect(found).toEqual(['needs-repro']);
    expect(
      filterOptions([{ label: 'prepare' }, { label: 'a-rep' }], 'rep').map((o) => o.label),
    ).toEqual(['a-rep', 'prepare']);
  });

  test('every word of the query must match', () => {
    expect(filterOptions(labels, 'first good').map((o) => o.label)).toEqual(['good-first-issue']);
    expect(filterOptions(labels, 'first zzz')).toEqual([]);
  });
});

describe('matchRuns', () => {
  test('marks the matched stretch', () => {
    expect(matchRuns('needs-repro', 'rep')).toEqual([
      { text: 'needs-', hit: false },
      { text: 'rep', hit: true },
      { text: 'ro', hit: false },
    ]);
  });

  test('keeps the original casing', () => {
    expect(matchRuns('Debugging', 'BUG')).toEqual([
      { text: 'De', hit: false },
      { text: 'bug', hit: true },
      { text: 'ging', hit: false },
    ]);
  });

  test('returns one plain run without a query or a match', () => {
    expect(matchRuns('api', '')).toEqual([{ text: 'api', hit: false }]);
    expect(matchRuns('api', 'zz')).toEqual([{ text: 'api', hit: false }]);
  });
});

describe('chipSummary', () => {
  test('shows everything up to the limit', () => {
    expect(chipSummary([1, 2, 3], 3)).toEqual({ shown: [1, 2, 3], hidden: 0 });
  });

  test('counts the chips past the limit', () => {
    expect(chipSummary([1, 2, 3, 4, 5], 3)).toEqual({ shown: [1, 2, 3], hidden: 2 });
  });
});

describe('stepIndex', () => {
  test('wraps at both ends', () => {
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
  });

  test('starts at the first item going down and the last going up', () => {
    expect(stepIndex(-1, 1, 3)).toBe(0);
    expect(stepIndex(-1, -1, 3)).toBe(2);
  });

  test('has no index in an empty list', () => {
    expect(stepIndex(-1, 1, 0)).toBe(-1);
  });
});

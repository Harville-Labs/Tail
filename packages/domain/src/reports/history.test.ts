import { describe, expect, test } from 'bun:test';
import { facts, move, status } from './fixtures.ts';
import {
  completedAt,
  historyOf,
  startedAt,
  statusCategoryOf,
  triageStays,
  valueAt,
} from './history.ts';

const at = (iso: string) => new Date(iso).getTime();

describe('statusCategoryOf', () => {
  test('reads the category of a status snapshot', () => {
    expect(statusCategoryOf(status('review'))).toBe('review');
  });
  test('maps the status names stored before projects had their own statuses', () => {
    expect(statusCategoryOf('todo')).toBe('unstarted');
    expect(statusCategoryOf('in_progress')).toBe('started');
    expect(statusCategoryOf('in_review')).toBe('review');
    expect(statusCategoryOf('done')).toBe('completed');
    expect(statusCategoryOf('triage')).toBe('triage');
    expect(statusCategoryOf('canceled')).toBe('canceled');
  });
  test('gives null for anything else', () => {
    expect(statusCategoryOf('In progress')).toBeNull();
    expect(statusCategoryOf({ category: 'shipped' })).toBeNull();
    expect(statusCategoryOf(null)).toBeNull();
  });
});

describe('historyOf', () => {
  test('an issue that never changed keeps its current values from creation', () => {
    const history = historyOf(facts({ category: 'backlog', milestoneId: 'm1', estimate: 3 }));
    expect(history.category).toEqual([{ at: at('2026-11-02T09:00:00Z'), value: 'backlog' }]);
    expect(history.milestone).toEqual([{ at: at('2026-11-02T09:00:00Z'), value: 'm1' }]);
    expect(history.estimate).toEqual([{ at: at('2026-11-02T09:00:00Z'), value: 3 }]);
  });

  test('the value at creation is the first change’s from, in either stored shape', () => {
    const history = historyOf(
      facts({
        category: 'completed',
        events: [
          move('2026-11-03T00:00:00Z', 'todo', 'in_progress'),
          move('2026-11-05T00:00:00Z', status('started'), status('completed')),
        ],
      }),
    );
    expect(history.category.map((s) => s.value)).toEqual(['unstarted', 'started', 'completed']);
  });

  test('sorts events by time and ignores fields and payloads it does not read', () => {
    const history = historyOf(
      facts({
        category: 'started',
        events: [
          move('2026-11-04T00:00:00Z', status('unstarted'), status('started')),
          { at: new Date('2026-11-03T00:00:00Z'), changes: { title: { from: 'a', to: 'b' } } },
          { at: new Date('2026-11-03T12:00:00Z'), changes: 'not an object' },
          move('2026-11-03T00:00:00Z', status('triage'), status('unstarted')),
        ],
      }),
    );
    expect(history.category.map((s) => s.value)).toEqual(['triage', 'unstarted', 'started']);
  });

  test('skips a status change it cannot read', () => {
    const history = historyOf(
      facts({ category: 'started', events: [move('2026-11-03T00:00:00Z', 'mystery', 'nope')] }),
    );
    expect(history.category.map((s) => s.value)).toEqual(['started']);
  });

  test('reads milestone snapshots and estimates, including removing them', () => {
    const history = historyOf(
      facts({
        milestoneId: null,
        estimate: 5,
        events: [
          {
            at: new Date('2026-11-03T00:00:00Z'),
            changes: {
              milestone: { from: null, to: { id: 'm1', title: 'Launch' } },
              estimate: { from: null, to: 2 },
            },
          },
          {
            at: new Date('2026-11-04T00:00:00Z'),
            changes: {
              milestone: { from: { id: 'm1', title: 'Launch' }, to: null },
              estimate: { from: 2, to: 5 },
            },
          },
        ],
      }),
    );
    expect(history.milestone.map((s) => s.value)).toEqual([null, 'm1', null]);
    expect(history.estimate.map((s) => s.value)).toEqual([null, 2, 5]);
  });

  test('an event stamped before creation counts from creation', () => {
    const history = historyOf(
      facts({ category: 'backlog', events: [move('2026-11-01T00:00:00Z', 'triage', 'backlog')] }),
    );
    expect(history.category[1]?.at).toBe(at('2026-11-02T09:00:00Z'));
  });
});

describe('valueAt', () => {
  const steps = [
    { at: 10, value: 'a' },
    { at: 20, value: 'b' },
  ];
  test('is undefined before the first step, then the latest step at or before the time', () => {
    expect(valueAt(steps, 9)).toBeUndefined();
    expect(valueAt(steps, 10)).toBe('a');
    expect(valueAt(steps, 19)).toBe('a');
    expect(valueAt(steps, 20)).toBe('b');
    expect(valueAt(steps, 99)).toBe('b');
  });
});

describe('completedAt and startedAt', () => {
  test('completion is the start of the final run in completed', () => {
    const history = historyOf(
      facts({
        category: 'completed',
        events: [
          move('2026-11-03T00:00:00Z', status('triage'), status('started')),
          move('2026-11-04T00:00:00Z', status('started'), status('completed')),
          move('2026-11-05T00:00:00Z', status('completed'), status('started')),
          move('2026-11-06T00:00:00Z', status('started'), status('completed')),
          move('2026-11-07T00:00:00Z', status('completed'), status('completed')),
        ],
      }),
    );
    expect(completedAt(history)).toBe(at('2026-11-06T00:00:00Z'));
    expect(startedAt(history)).toBe(at('2026-11-03T00:00:00Z'));
  });

  test('an open or canceled issue has no completion', () => {
    expect(completedAt(historyOf(facts({ category: 'started' })))).toBeNull();
    expect(completedAt(historyOf(facts({ category: 'canceled' })))).toBeNull();
  });

  test('an issue created completed completes at creation', () => {
    expect(completedAt(historyOf(facts({ category: 'completed' })))).toBe(
      at('2026-11-02T09:00:00Z'),
    );
  });

  test('work starts at review when an issue skipped started, and never when it skipped both', () => {
    const viaReview = historyOf(
      facts({
        category: 'review',
        events: [move('2026-11-04T00:00:00Z', status('unstarted'), status('review'))],
      }),
    );
    expect(startedAt(viaReview)).toBe(at('2026-11-04T00:00:00Z'));
    expect(startedAt(historyOf(facts({ category: 'completed' })))).toBeNull();
  });
});

describe('triageStays', () => {
  test('lists each stay in triage, with an open end while it still waits', () => {
    const history = historyOf(
      facts({
        category: 'triage',
        events: [
          move('2026-11-03T09:00:00Z', status('triage'), status('backlog')),
          move('2026-11-04T09:00:00Z', status('backlog'), status('triage')),
        ],
      }),
    );
    expect(triageStays(history)).toEqual([
      { start: at('2026-11-02T09:00:00Z'), end: at('2026-11-03T09:00:00Z') },
      { start: at('2026-11-04T09:00:00Z'), end: null },
    ]);
  });

  test('an issue that never entered triage has no stays', () => {
    expect(triageStays(historyOf(facts({ category: 'backlog' })))).toEqual([]);
  });
});

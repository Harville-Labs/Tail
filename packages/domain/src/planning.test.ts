import { describe, expect, test } from 'bun:test';
import { type MilestoneFields, mergeMilestone } from './milestone-sync.ts';
import {
  addDays,
  DueDate,
  dueState,
  Estimate,
  formatDueDate,
  progressOf,
  sumEstimates,
} from './planning.ts';

describe('DueDate', () => {
  test('takes calendar dates and refuses impossible ones', () => {
    expect(DueDate.safeParse('2026-02-28').success).toBe(true);
    expect(DueDate.safeParse('2028-02-29').success).toBe(true);
    expect(DueDate.safeParse('2026-02-29').success).toBe(false);
    expect(DueDate.safeParse('2026-13-01').success).toBe(false);
    expect(DueDate.safeParse('2026-12-01T00:00:00Z').success).toBe(false);
  });
});

describe('Estimate', () => {
  test('is a whole, non-negative number of points', () => {
    expect(Estimate.safeParse(0).success).toBe(true);
    expect(Estimate.safeParse(13).success).toBe(true);
    expect(Estimate.safeParse(-1).success).toBe(false);
    expect(Estimate.safeParse(2.5).success).toBe(false);
  });
});

describe('dueState', () => {
  const today = '2026-11-29';
  test('an open issue past its date is overdue', () => {
    expect(dueState('2026-11-28', false, today)).toBe('overdue');
  });
  test('today and the next three days are due soon, the fourth is not', () => {
    expect(dueState(today, false, today)).toBe('soon');
    expect(dueState('2026-12-02', false, today)).toBe('soon');
    expect(dueState('2026-12-03', false, today)).toBeNull();
  });
  test('closed work and work with no date are neither', () => {
    expect(dueState('2026-11-01', true, today)).toBeNull();
    expect(dueState(null, false, today)).toBeNull();
  });
  test('addDays crosses month and year ends', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
  test('formats a date without shifting it by time zone', () => {
    expect(formatDueDate('2026-12-01')).toBe('Dec 1, 2026');
  });
});

describe('progressOf', () => {
  test('counts closed issues and sums estimates of all and of closed', () => {
    expect(
      progressOf([
        { category: 'completed', estimate: 3 },
        { category: 'canceled', estimate: null },
        { category: 'started', estimate: 5 },
        { category: 'triage', estimate: null },
      ]),
    ).toEqual({ total: 4, closed: 2, points: { total: 8, closed: 3 } });
  });
  test('has no points when no issue is estimated', () => {
    expect(progressOf([{ category: 'started', estimate: null }]).points).toBeNull();
    expect(sumEstimates([{ estimate: null }])).toBeNull();
    expect(sumEstimates([{ estimate: 2 }, { estimate: 0 }])).toBe(2);
  });
});

describe('mergeMilestone', () => {
  const base: MilestoneFields = {
    title: 'v1.0',
    description: 'First release',
    dueDate: '2026-12-01',
    state: 'open',
  };
  const earlier = new Date('2026-11-01T10:00:00Z');
  const later = new Date('2026-11-01T10:05:00Z');
  const side = (fields: Partial<MilestoneFields>, updatedAt: Date) => ({
    fields: { ...base, ...fields },
    updatedAt,
  });

  test('a due date moved in Tail is pushed, and one moved on the provider is pulled', () => {
    const pushed = mergeMilestone(base, side({ dueDate: '2026-12-15' }, earlier), side({}, later));
    expect(pushed.toRemote).toEqual({ dueDate: '2026-12-15' });
    const pulled = mergeMilestone(base, side({}, later), side({ dueDate: null }, earlier));
    expect(pulled.toLocal).toEqual({ dueDate: null });
  });

  test('edits to different fields on each side both survive', () => {
    const result = mergeMilestone(
      base,
      side({ state: 'closed' }, earlier),
      side({ description: 'Ships in December' }, later),
    );
    expect(result.toRemote).toEqual({ state: 'closed' });
    expect(result.toLocal).toEqual({ description: 'Ships in December' });
    expect(result.nextBase).toEqual({ ...base, state: 'closed', description: 'Ships in December' });
  });

  test('a due date changed on both sides takes the later edit and records the conflict', () => {
    const result = mergeMilestone(
      base,
      side({ dueDate: '2026-12-10' }, earlier),
      side({ dueDate: '2026-12-20' }, later),
    );
    expect(result.toLocal).toEqual({ dueDate: '2026-12-20' });
    expect(result.conflicts).toEqual([
      { field: 'dueDate', local: '2026-12-10', remote: '2026-12-20', winner: 'remote' },
    ]);
  });
});

import { describe, expect, test } from 'bun:test';
import { cycleDates, cycleWhen } from './cycles.ts';

const cycle = { startDate: '2026-12-07', endDate: '2026-12-20', daysLeft: 5 };

describe('cycle dates', () => {
  test('a cycle shows its first and last day', () => {
    expect(cycleDates(cycle)).toBe('Dec 7, 2026 to Dec 20, 2026');
  });

  test('the current cycle counts days left; others say when they start or ended', () => {
    expect(cycleWhen({ ...cycle, state: 'current' })).toBe('5 days left');
    expect(cycleWhen({ ...cycle, state: 'current', daysLeft: 1 })).toBe('1 day left');
    expect(cycleWhen({ ...cycle, state: 'upcoming' })).toBe('Starts Dec 7, 2026');
    expect(cycleWhen({ ...cycle, state: 'past' })).toBe('Ended Dec 20, 2026');
  });
});

import { describe, expect, test } from 'bun:test';
import { milestoneInput, milestoneValues, parseMilestoneState } from './milestone-form.ts';

function form(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [k, v] of entries) data.append(k, v);
  return data;
}

describe('milestone form', () => {
  test('an empty due date means none', () => {
    const values = milestoneValues(form([['title', 'v1.0']]));
    expect(values).toEqual({ title: 'v1.0', description: '', dueDate: '' });
    expect(milestoneInput(values)).toEqual({ title: 'v1.0', description: '', dueDate: null });
    expect(milestoneInput({ ...values, dueDate: '2026-12-01' }).dueDate).toBe('2026-12-01');
  });

  test('close and reopen send a state; anything else is refused', () => {
    expect(parseMilestoneState(form([['state', 'closed']]))).toBe('closed');
    expect(parseMilestoneState(form([['state', 'open']]))).toBe('open');
    expect(parseMilestoneState(form([['state', 'done']]))).toBeNull();
  });
});

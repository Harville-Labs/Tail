import type { DueFilter, Shape } from '@tail/domain';

export const DUE_LABELS: Record<DueFilter, string> = {
  overdue: 'Overdue',
  soon: 'Due soon',
  set: 'Has a due date',
  none: 'No due date',
};

export const SHAPE_OPTIONS: { value: Shape; label: string }[] = [
  { value: 'sub-issue', label: 'Has a parent' },
  { value: 'epic', label: 'Epic (has sub-issues)' },
  { value: 'blocked', label: 'Blocked' },
];

export function toggle<T>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

import { type DueState, dueState, formatDueDate } from '@tail/domain';

/** The reader's calendar date in their own time zone, like `2026-12-01`. */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export type DueBadge = { text: string; state: DueState };

/** How a due date reads, and whether it is overdue or due soon for the reader. */
export function dueBadge(dueDate: string, closed: boolean, today: string): DueBadge {
  const state = dueState(dueDate, closed, today);
  const date = formatDueDate(dueDate);
  if (state === 'overdue') return { text: `Overdue · ${date}`, state };
  if (state === 'soon') return { text: `Due ${date}`, state };
  return { text: date, state };
}

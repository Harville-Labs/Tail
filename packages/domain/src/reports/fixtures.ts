import type { StatusCategory } from '../status.ts';
import { historyOf, type IssueFacts, type IssueHistory } from './history.ts';

/** A status snapshot as `issue.updated` events store it. */
export const status = (category: string) => ({ id: 'x', name: category, category });

/** An `issue.updated` event that moved an issue between two statuses. */
export const move = (iso: string, from: unknown, to: unknown) => ({
  at: new Date(iso),
  changes: { status: { from, to } },
});

/** An issue's facts for report tests: a task from the web, in triage, created 2026-11-02. */
export function facts(overrides: Partial<IssueFacts> = {}): IssueFacts {
  return {
    id: 'issue',
    type: 'task',
    source: 'web',
    createdAt: new Date('2026-11-02T09:00:00Z'),
    category: 'triage',
    milestoneId: null,
    estimate: null,
    events: [],
    ...overrides,
  };
}

/**
 * An issue created at `created` in the `start` category that then moves through `path`, one
 * status change per entry at the time given.
 */
export function journey(
  created: string,
  path: readonly [iso: string, category: StatusCategory][],
  overrides: Partial<IssueFacts> & { start?: StatusCategory } = {},
): IssueHistory {
  const { start = 'triage', ...rest } = overrides;
  const categories = [start, ...path.map(([, category]) => category)];
  const events = path.map(([iso, category], i) =>
    move(iso, status(categories[i] ?? start), status(category)),
  );
  return historyOf(
    facts({ ...rest, createdAt: new Date(created), category: categories.at(-1) ?? start, events }),
  );
}

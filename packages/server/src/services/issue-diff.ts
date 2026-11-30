import type { StatusRef, UserId } from '@tail/domain';
import { type CycleRef, cycleChange } from './cycles.ts';
import { milestoneChange } from './issue-planning.ts';
import type { IssueView } from './issue-view.ts';
import type { MilestoneRef } from './milestones.ts';
import { statusRef } from './statuses.ts';

type Change = { from: unknown; to: unknown } | { edited: true };

/** Changes to these fields are pushed to linked provider issues. */
export const SYNCED_CHANGES = [
  'title',
  'body',
  'type',
  'assigneeId',
  'milestone',
  'dueDate',
  'estimate',
] as const;

export function diff(
  current: IssueView,
  next: {
    title?: string | undefined;
    body?: string | undefined;
    type?: IssueView['type'] | undefined;
    status: StatusRef;
    priority?: IssueView['priority'] | undefined;
    assigneeId?: UserId | null | undefined;
    milestone?: MilestoneRef | null | undefined;
    cycle?: CycleRef | null | undefined;
    dueDate?: string | null | undefined;
    estimate?: number | null | undefined;
  },
): Record<string, Change> {
  const changes: Record<string, Change> = {};
  if (next.title !== undefined && next.title !== current.title) {
    changes.title = { from: current.title, to: next.title };
  }
  if (next.body !== undefined && next.body !== current.body) {
    changes.body = { edited: true };
  }
  if (next.status.id !== current.status.id) {
    changes.status = { from: statusRef(current.status), to: statusRef(next.status) };
  }
  if (next.milestone !== undefined && next.milestone?.id !== current.milestone?.id) {
    changes.milestone = {
      from: milestoneChange(current.milestone),
      to: milestoneChange(next.milestone),
    };
  }
  if (next.cycle !== undefined && next.cycle?.id !== current.cycle?.id) {
    changes.cycle = { from: cycleChange(current.cycle), to: cycleChange(next.cycle) };
  }
  for (const field of ['type', 'priority', 'dueDate', 'estimate'] as const) {
    const value = next[field];
    if (value !== undefined && value !== current[field]) {
      changes[field] = { from: current[field], to: value };
    }
  }
  const assignee = current.assignee?.id ?? null;
  if (next.assigneeId !== undefined && next.assigneeId !== assignee) {
    changes.assigneeId = { from: assignee, to: next.assigneeId };
  }
  return changes;
}

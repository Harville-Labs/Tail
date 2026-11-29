import {
  IssuePriority,
  IssueStatus,
  IssueType,
  type IssuePriority as Priority,
  type IssueStatus as Status,
  type IssueType as Type,
  UserId,
} from '@tail/domain';

type Schema<T> = { safeParse(value: unknown): { success: boolean; data?: T } };

/** `none` means unassigned; a string is a user id. */
export type AssigneeFilter = 'none' | string | null;

export const ISSUE_STATES = ['open', 'closed', 'all'] as const;
export type IssueState = (typeof ISSUE_STATES)[number];

export type IssueFilters = {
  state: IssueState;
  status: Status[];
  priority: Priority[];
  type: Type[];
  assignee: AssigneeFilter;
  label: string | null;
  q: string;
};

export const EMPTY_FILTERS: IssueFilters = {
  state: 'open',
  status: [],
  priority: [],
  type: [],
  assignee: null,
  label: null,
  q: '',
};

function many<T extends string>(params: URLSearchParams, name: string, schema: Schema<T>): T[] {
  const values = params.getAll(name).flatMap((v) => v.split(','));
  return [...new Set(values.filter((v): v is T => schema.safeParse(v).success))];
}

function assignee(value: string | null): AssigneeFilter {
  const text = value?.trim();
  if (!text) return null;
  return text === 'none' || UserId.safeParse(text).success ? text : null;
}

/** Reads filters from a URL, dropping values that aren't valid rather than failing the page. */
export function parseFilters(params: URLSearchParams): IssueFilters {
  const state = ISSUE_STATES.find((s) => s === params.get('state')) ?? 'open';
  return {
    state,
    status: many(params, 'status', IssueStatus),
    priority: many(params, 'priority', IssuePriority),
    type: many(params, 'type', IssueType),
    assignee: assignee(params.get('assignee')),
    label: params.get('label')?.trim() || null,
    q: params.get('q')?.trim().slice(0, 200) ?? '',
  };
}

export function filtersToSearch(filters: IssueFilters): string {
  const params = new URLSearchParams();
  if (filters.state !== 'open') params.set('state', filters.state);
  if (filters.status.length) params.set('status', filters.status.join(','));
  if (filters.priority.length) params.set('priority', filters.priority.join(','));
  if (filters.type.length) params.set('type', filters.type.join(','));
  if (filters.assignee) params.set('assignee', filters.assignee);
  if (filters.label) params.set('label', filters.label);
  if (filters.q) params.set('q', filters.q);
  const text = params.toString();
  return text ? `?${text}` : '';
}

export function activeFilterCount(filters: IssueFilters): number {
  return (
    filters.status.length +
    filters.priority.length +
    filters.type.length +
    (filters.assignee ? 1 : 0) +
    (filters.label ? 1 : 0) +
    (filters.q ? 1 : 0)
  );
}

export function toggle<T>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

export type ListInput = {
  state?: 'open' | 'closed';
  status?: Status[];
  priority?: Priority[];
  type?: Type[];
  assigneeId?: UserId | null;
  label?: string;
  q?: string;
};

/** The service's list input for these filters. */
export function toListInput(filters: IssueFilters): ListInput {
  const input: ListInput = {};
  if (filters.status.length) input.status = filters.status;
  else if (filters.state !== 'all') input.state = filters.state;
  if (filters.priority.length) input.priority = filters.priority;
  if (filters.type.length) input.type = filters.type;
  if (filters.assignee) {
    input.assigneeId = filters.assignee === 'none' ? null : UserId.parse(filters.assignee);
  }
  if (filters.label) input.label = filters.label;
  if (filters.q) input.q = filters.q;
  return input;
}

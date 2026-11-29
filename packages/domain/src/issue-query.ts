import { z } from 'zod';
import { StatusId, UserId } from './ids.ts';
import {
  ISSUE_PRIORITIES,
  ISSUE_TYPES,
  IssuePriority,
  IssueType,
  type IssuePriority as Priority,
  type IssueType as Type,
} from './issue.ts';

type Schema<T> = { safeParse(value: unknown): { success: boolean; data?: T } };

export const DUE_FILTERS = ['overdue', 'soon', 'set', 'none'] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

/** `none` means unassigned; a string is a user id. */
export type AssigneeFilter = 'none' | string | null;

export const ISSUE_STATES = ['open', 'closed', 'all'] as const;
export type IssueState = (typeof ISSUE_STATES)[number];

export const SORTS = ['number', 'due'] as const;
export type IssueSort = (typeof SORTS)[number];

/** `none` means issues with no milestone; any other string is a milestone title. */
export type MilestoneFilter = 'none' | string | null;
export const SHAPES = ['sub-issue', 'epic', 'blocked'] as const;
export type Shape = (typeof SHAPES)[number];
const ShapeSchema = z.enum(SHAPES);

/**
 * `current` follows whichever cycle is running, so a saved link stays useful from one cycle to
 * the next; `none` means issues in no cycle; a number is that cycle.
 */
export type CycleFilter = 'current' | 'none' | number | null;

const MAX_Q = 200;
const MAX_NAME = 255;

export type IssueFilters = {
  state: IssueState;
  /** Status ids. */
  status: StatusId[];
  priority: Priority[];
  type: Type[];
  assignee: AssigneeFilter;
  label: string | null;
  milestone: MilestoneFilter;
  cycle: CycleFilter;
  due: DueFilter | null;
  /** Issues that are all of these: a sub-issue, an epic, blocked. */
  shape: Shape[];
  q: string;
  sort: IssueSort;
};

export const EMPTY_FILTERS: IssueFilters = {
  state: 'open',
  status: [],
  priority: [],
  type: [],
  assignee: null,
  label: null,
  milestone: null,
  cycle: null,
  due: null,
  shape: [],
  q: '',
  sort: 'number',
};

/** The URL parameters the filters own. Any other parameter is left alone. */
export const FILTER_PARAMS = [
  'state',
  'status',
  'priority',
  'type',
  'assignee',
  'label',
  'milestone',
  'cycle',
  'due',
  'is',
  'q',
  'sort',
] as const;
const OWNED: ReadonlySet<string> = new Set(FILTER_PARAMS);

function values(params: URLSearchParams, name: string): string[] {
  return params.getAll(name).flatMap((v) => v.split(','));
}

function many<T extends string>(params: URLSearchParams, name: string, schema: Schema<T>): T[] {
  return [...new Set(values(params, name).filter((v): v is T => schema.safeParse(v).success))];
}

function assignee(value: string | null): AssigneeFilter {
  const text = value?.trim();
  if (!text) return null;
  return text === 'none' || UserId.safeParse(text).success ? text : null;
}

function cycle(value: string | null): CycleFilter {
  const text = value?.trim();
  if (text === 'current' || text === 'none') return text;
  return text && /^[1-9][0-9]{0,8}$/.test(text) ? Number(text) : null;
}

/** Reads filters from a URL, dropping values that aren't valid rather than failing the page. */
export function parseFilters(params: URLSearchParams): IssueFilters {
  const state = ISSUE_STATES.find((s) => s === params.get('state')) ?? 'open';
  return {
    state,
    status: many(params, 'status', StatusId),
    priority: many(params, 'priority', IssuePriority),
    type: many(params, 'type', IssueType),
    assignee: assignee(params.get('assignee')),
    label: params.get('label')?.trim() || null,
    milestone: params.get('milestone')?.trim().slice(0, MAX_NAME) || null,
    cycle: cycle(params.get('cycle')),
    due: DUE_FILTERS.find((d) => d === params.get('due')) ?? null,
    shape: many(params, 'is', ShapeSchema),
    q: params.get('q')?.trim().slice(0, MAX_Q) ?? '',
    sort: SORTS.find((s) => s === params.get('sort')) ?? 'number',
  };
}

function oneOf(name: string, value: string, allowed: readonly string[]): string | null {
  return allowed.includes(value)
    ? null
    : `${name}: "${value}" is not one of ${allowed.join(', ')}.`;
}

/**
 * What `parseFilters` would silently drop from these parameters, as messages, so a saved query
 * can be refused instead of quietly changing meaning. Parameters the filters don't own are not
 * checked: another version of Tail may understand them.
 */
export function filterProblems(params: URLSearchParams): string[] {
  const problems: string[] = [];
  const check = (name: string, test: (value: string) => string | null) => {
    for (const value of values(params, name)) {
      const problem = test(value.trim());
      if (problem) problems.push(problem);
    }
  };
  check('state', (v) => oneOf('state', v, ISSUE_STATES));
  check('status', (v) =>
    StatusId.safeParse(v).success ? null : `status: "${v}" is not a status id.`,
  );
  check('priority', (v) => oneOf('priority', v, ISSUE_PRIORITIES));
  check('type', (v) => oneOf('type', v, ISSUE_TYPES));
  for (const v of params.getAll('assignee')) {
    if (assignee(v) === null) problems.push(`assignee: "${v}" is not "none" or a user id.`);
  }
  for (const v of params.getAll('cycle')) {
    if (cycle(v) === null)
      problems.push(`cycle: "${v}" is not "current", "none", or a cycle number.`);
  }
  check('due', (v) => oneOf('due', v, DUE_FILTERS));
  check('is', (v) => oneOf('is', v, SHAPES));
  check('sort', (v) => oneOf('sort', v, SORTS));
  if ((params.get('q')?.trim().length ?? 0) > MAX_Q) {
    problems.push(`q: a search is at most ${MAX_Q} characters.`);
  }
  for (const name of ['label', 'milestone']) {
    if ((params.get(name)?.trim().length ?? 0) > MAX_NAME) {
      problems.push(`${name}: at most ${MAX_NAME} characters.`);
    }
  }
  return problems;
}

/**
 * The URL search string for these filters, starting with `?` unless empty. Parameters in `keep`
 * that the filters don't own, such as a newer version's filter or the active view, carry over.
 */
export function filtersToSearch(
  filters: IssueFilters,
  keep: Iterable<[string, string]> = [],
): string {
  const params = new URLSearchParams();
  if (filters.state !== 'open') params.set('state', filters.state);
  if (filters.status.length) params.set('status', filters.status.join(','));
  if (filters.priority.length) params.set('priority', filters.priority.join(','));
  if (filters.type.length) params.set('type', filters.type.join(','));
  if (filters.assignee) params.set('assignee', filters.assignee);
  if (filters.label) params.set('label', filters.label);
  if (filters.milestone) params.set('milestone', filters.milestone);
  if (filters.cycle !== null) params.set('cycle', String(filters.cycle));
  if (filters.due) params.set('due', filters.due);
  if (filters.shape.length) params.set('is', filters.shape.join(','));
  if (filters.q) params.set('q', filters.q);
  if (filters.sort !== 'number') params.set('sort', filters.sort);
  for (const [name, value] of keep) if (!OWNED.has(name)) params.append(name, value);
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
    (filters.milestone ? 1 : 0) +
    (filters.cycle !== null ? 1 : 0) +
    (filters.due ? 1 : 0) +
    filters.shape.length +
    (filters.q ? 1 : 0)
  );
}

export type ListInput = {
  state?: 'open' | 'closed';
  status?: StatusId[];
  priority?: Priority[];
  type?: Type[];
  assigneeId?: UserId | null;
  label?: string;
  milestone?: string | null;
  cycle?: 'current' | number | null;
  due?: DueFilter;
  q?: string;
  sort?: 'due';
  hasParent?: boolean;
  epic?: boolean;
  blocked?: boolean;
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
  if (filters.milestone) input.milestone = filters.milestone === 'none' ? null : filters.milestone;
  if (filters.cycle !== null) input.cycle = filters.cycle === 'none' ? null : filters.cycle;
  if (filters.due) input.due = filters.due;
  if (filters.q) input.q = filters.q;
  if (filters.sort === 'due') input.sort = 'due';
  if (filters.shape.includes('sub-issue')) input.hasParent = true;
  if (filters.shape.includes('epic')) input.epic = true;
  if (filters.shape.includes('blocked')) input.blocked = true;
  return input;
}

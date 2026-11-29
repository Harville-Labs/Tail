import { z } from 'zod';
import { StatusId } from './ids.ts';
import type { CloseReason, SyncState } from './sync.ts';

/** The fixed categories every project status belongs to, in board order. */
export const STATUS_CATEGORIES = [
  'triage',
  'backlog',
  'unstarted',
  'started',
  'review',
  'completed',
  'canceled',
] as const;
export const StatusCategory = z.enum(STATUS_CATEGORIES);
export type StatusCategory = z.infer<typeof StatusCategory>;

export const CATEGORY_LABELS: Record<StatusCategory, string> = {
  triage: 'Triage',
  backlog: 'Backlog',
  unstarted: 'Unstarted',
  started: 'Started',
  review: 'Review',
  completed: 'Completed',
  canceled: 'Canceled',
};

export const CATEGORY_DESCRIPTIONS: Record<StatusCategory, string> = {
  triage: 'New and reported issues wait here until someone accepts them.',
  backlog: 'Accepted issues nobody plans to start yet.',
  unstarted: 'Planned work, ready to pick up. Reopened issues land here.',
  started: 'Work in progress.',
  review: 'Waiting on review. A ready pull request moves its issue here.',
  completed: 'Finished. A merged pull request that closes an issue moves it here.',
  canceled: "Closed without doing it: duplicates and won't-fix.",
};

const CLOSED_CATEGORIES: ReadonlySet<StatusCategory> = new Set(['completed', 'canceled']);

export function isClosedCategory(category: StatusCategory): boolean {
  return CLOSED_CATEGORIES.has(category);
}

/** Categories a project must always have a status in. `started` and `review` may be empty. */
export const REQUIRED_CATEGORIES = [
  'triage',
  'backlog',
  'unstarted',
  'completed',
  'canceled',
] as const satisfies readonly StatusCategory[];
type RequiredCategory = (typeof REQUIRED_CATEGORIES)[number];

export const StatusName = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine((name) => !name.includes(','), 'must not contain a comma');
export const StatusColor = z.string().regex(/^#[0-9a-f]{6}$/i, 'must be a hex color like #6e56cf');

/** The statuses a new project starts with: one per category. */
export const DEFAULT_STATUSES: readonly {
  name: string;
  category: StatusCategory;
  color: string;
}[] = [
  { name: 'Triage', category: 'triage', color: '#e5a50a' },
  { name: 'Backlog', category: 'backlog', color: '#8b8d98' },
  { name: 'Todo', category: 'unstarted', color: '#8b8d98' },
  { name: 'In progress', category: 'started', color: '#6e56cf' },
  { name: 'In review', category: 'review', color: '#12a594' },
  { name: 'Done', category: 'completed', color: '#30a46c' },
  { name: 'Canceled', category: 'canceled', color: '#8b8d98' },
];

/** A status as issues, events, and the API name it. Events keep the name it had at the time. */
export const StatusRef = z.object({ id: StatusId, name: z.string(), category: StatusCategory });
export type StatusRef = z.infer<typeof StatusRef>;

/** One of a project's statuses, as the project's settings list it. */
export type ProjectStatus = StatusRef & { color: string; position: number };

type Ordered = { category: StatusCategory; position: number };

export const categoryRank = (category: StatusCategory) => STATUS_CATEGORIES.indexOf(category);

/** Board order: by category, then by position within the category. */
export function boardOrder<S extends Ordered>(statuses: readonly S[]): S[] {
  return [...statuses].sort(
    (a, b) => categoryRank(a.category) - categoryRank(b.category) || a.position - b.position,
  );
}

/**
 * A project's statuses with each category's default, the first by position. Built once with
 * `toWorkflow`, so code that needs a default never meets a project that lacks one.
 */
export type Workflow = {
  statuses: readonly ProjectStatus[];
  defaults: Record<RequiredCategory, ProjectStatus> &
    Partial<Record<'started' | 'review', ProjectStatus>>;
};

/** Builds a workflow, or throws when a required category has no status. */
export function toWorkflow(statuses: readonly ProjectStatus[]): Workflow {
  const ordered = boardOrder(statuses);
  const first = (category: StatusCategory) => ordered.find((s) => s.category === category);
  const missing = REQUIRED_CATEGORIES.filter((category) => !first(category));
  if (missing.length > 0) {
    throw new Error(`The project has no status in ${missing.join(', ')}.`);
  }
  const defaults = Object.fromEntries(
    STATUS_CATEGORIES.flatMap((category) => {
      const found = first(category);
      return found ? [[category, found]] : [];
    }),
  ) as Workflow['defaults'];
  return { statuses: ordered, defaults };
}

export function syncStateOf(status: { category: StatusCategory }): SyncState {
  return isClosedCategory(status.category) ? 'closed' : 'open';
}

/** Why an issue in this status is closed, from its category; null while open. */
export function closeReasonOf(status: { category: StatusCategory }): CloseReason | null {
  if (status.category === 'completed') return 'completed';
  if (status.category === 'canceled') return 'not_planned';
  return null;
}

const CLOSED_BY_REASON: Record<CloseReason, 'completed' | 'canceled'> = {
  completed: 'completed',
  not_planned: 'canceled',
};

/**
 * Maps a provider's open/closed state, and its close reason when it has one, onto a Tail status.
 * A status that already agrees is kept, so closing on GitHub leaves a canceled issue canceled.
 * Otherwise open takes the `unstarted` default; closed takes the default of the reason's category
 * (`completed` or `canceled`), or the `completed` default when the reason is unknown.
 */
export function statusForSyncState(
  workflow: Workflow,
  state: SyncState,
  current: StatusRef,
  closeReason: CloseReason | null = null,
): StatusRef {
  if (state === 'open') {
    return syncStateOf(current) === 'open' ? current : workflow.defaults.unstarted;
  }
  if (closeReason === null) {
    return syncStateOf(current) === 'closed' ? current : workflow.defaults.completed;
  }
  const category = CLOSED_BY_REASON[closeReason];
  return current.category === category ? current : workflow.defaults[category];
}

/** Why a status can't be removed, or null when it can. */
export function removalProblem(
  statuses: readonly StatusRef[],
  id: StatusId,
  issueCount: number,
  replacementId: StatusId | null,
): string | null {
  const status = statuses.find((s) => s.id === id);
  if (!status) return 'Status not found.';
  const required: readonly StatusCategory[] = REQUIRED_CATEGORIES;
  const siblings = statuses.filter((s) => s.category === status.category && s.id !== id);
  if (required.includes(status.category) && siblings.length === 0) {
    return `${status.name} is the last ${CATEGORY_LABELS[status.category]} status. Add another ${CATEGORY_LABELS[status.category]} status before deleting it.`;
  }
  if (issueCount === 0) return null;
  if (replacementId === null) {
    return `${issueCount} issue${issueCount === 1 ? ' is' : 's are'} in ${status.name}. Choose a status to move ${issueCount === 1 ? 'it' : 'them'} to.`;
  }
  if (replacementId === id) return 'Choose a different status to move its issues to.';
  if (!statuses.some((s) => s.id === replacementId)) {
    return 'The replacement must be a status in the same project.';
  }
  return null;
}

/**
 * New positions after moving one status to `index` within its category. Positions are renumbered
 * 0..n-1 in that category; other categories are untouched. An index past either end clamps.
 */
export function reorderStatus(
  statuses: readonly ProjectStatus[],
  id: StatusId,
  index: number,
): { id: StatusId; position: number }[] {
  const moving = statuses.find((s) => s.id === id);
  if (!moving) return [];
  const rest = boardOrder(statuses.filter((s) => s.category === moving.category && s.id !== id));
  const at = Math.max(0, Math.min(rest.length, Math.trunc(index)));
  return [...rest.slice(0, at), moving, ...rest.slice(at)].map((s, position) => ({
    id: s.id,
    position,
  }));
}

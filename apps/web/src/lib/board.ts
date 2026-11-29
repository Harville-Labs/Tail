import { CATEGORY_LABELS, STATUS_CATEGORIES, type StatusCategory } from '@tail/domain';

type Status = { id: string; category: StatusCategory };

export type BoardCard<S extends Status = Status> = {
  id: string;
  status: S;
  version: number;
  number: number;
};

export type CardOrder = 'number' | 'due';

const newestFirst = (a: BoardCard, b: BoardCard) => b.number - a.number;

function soonestDue(a: { dueDate: string | null }, b: { dueDate: string | null }): number {
  if (a.dueDate === b.dueDate) return 0;
  if (a.dueDate === null) return 1;
  if (b.dueDate === null) return -1;
  return a.dueDate < b.dueDate ? -1 : 1;
}

/**
 * Groups cards into one column per status id, newest number first, or with `due` soonest due
 * date first and undated cards last.
 */
export function toColumns<C extends BoardCard & { dueDate: string | null }>(
  statuses: readonly { id: string }[],
  cards: readonly C[],
  order: CardOrder = 'number',
): Map<string, C[]> {
  const columns = new Map(statuses.map((s) => [s.id, [] as C[]]));
  for (const card of cards) columns.get(card.status.id)?.push(card);
  const compare =
    order === 'due' ? (a: C, b: C) => soonestDue(a, b) || newestFirst(a, b) : newestFirst;
  for (const column of columns.values()) column.sort(compare);
  return columns;
}

/** The board's statuses in groups by category, skipping empty categories. */
export function byCategory<S extends Status>(
  statuses: readonly S[],
): { category: StatusCategory; statuses: S[] }[] {
  return STATUS_CATEGORIES.map((category) => ({
    category,
    statuses: statuses.filter((s) => s.category === category),
  })).filter((group) => group.statuses.length > 0);
}

/**
 * Whether a board column group needs its category heading: only when it holds two or more
 * statuses, or one status named differently from the category, so "Triage" never sits over a
 * lone "Triage" column.
 */
export function showsCategoryHeading(group: {
  category: StatusCategory;
  statuses: readonly { name: string }[];
}): boolean {
  const [only, ...rest] = group.statuses;
  if (!only || rest.length > 0) return true;
  return only.name.trim().toLowerCase() !== CATEGORY_LABELS[group.category].toLowerCase();
}

/**
 * Issues grouped by status category in board order, each group ordered by its statuses' board
 * order and then newest first. Empty categories are left out.
 */
export function issuesByCategory<I extends { number: number; status: { id: string } }>(
  statuses: readonly Status[],
  issues: readonly I[],
): { category: StatusCategory; issues: I[] }[] {
  return byCategory(statuses)
    .map(({ category, statuses: members }) => ({
      category,
      issues: members.flatMap((status) =>
        issues.filter((i) => i.status.id === status.id).sort((a, b) => b.number - a.number),
      ),
    }))
    .filter((group) => group.issues.length > 0);
}

/** The status one column to the left or right, or null at the board's edge. */
export function neighbourStatus<S extends { id: string }>(
  statuses: readonly S[],
  id: string,
  step: -1 | 1,
): S | null {
  const index = statuses.findIndex((s) => s.id === id);
  return index < 0 ? null : (statuses[index + step] ?? null);
}

/** The cards with one moved to a new status; the same array when nothing changes. */
export function moveCard<C extends BoardCard>(
  cards: readonly C[],
  id: string,
  status: C['status'],
): readonly C[] {
  const card = cards.find((c) => c.id === id);
  if (!card || card.status.id === status.id) return cards;
  return cards.map((c) => (c.id === id ? { ...c, status } : c));
}

export type MoveResult =
  | { kind: 'moved'; version: number }
  | { kind: 'conflict'; message: string }
  | { kind: 'failed'; message: string };

/**
 * Applies a server answer to an optimistic move: keeps the move with the new version, or puts
 * the card back where it was.
 */
export function settleMove<C extends BoardCard>(
  cards: readonly C[],
  previous: C,
  result: MoveResult,
): readonly C[] {
  return cards.map((c) => {
    if (c.id !== previous.id) return c;
    return result.kind === 'moved' ? { ...c, version: result.version } : previous;
  });
}

/** Column counts, by status id, after one card moves from one status to another. */
export function shiftCount(
  counts: Readonly<Record<string, number>>,
  from: string,
  to: string,
): Record<string, number> {
  if (from === to) return { ...counts };
  return { ...counts, [from]: Math.max(0, (counts[from] ?? 0) - 1), [to]: (counts[to] ?? 0) + 1 };
}

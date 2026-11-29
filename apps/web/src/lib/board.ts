import { STATUS_CATEGORIES, type StatusCategory } from '@tail/domain';

type Status = { id: string; category: StatusCategory };

export type BoardCard<S extends Status = Status> = {
  id: string;
  status: S;
  version: number;
  number: number;
};

/** Groups cards into one column per status id, newest number first. */
export function toColumns<C extends BoardCard>(
  statuses: readonly { id: string }[],
  cards: readonly C[],
): Map<string, C[]> {
  const columns = new Map(statuses.map((s) => [s.id, [] as C[]]));
  for (const card of cards) columns.get(card.status.id)?.push(card);
  for (const column of columns.values()) column.sort((a, b) => b.number - a.number);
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

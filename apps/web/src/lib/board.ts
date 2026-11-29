import { ISSUE_STATUSES, type IssueStatus } from '@tail/domain';

export type BoardCard = { id: string; status: IssueStatus; version: number; number: number };

export type Columns<C extends BoardCard> = Record<IssueStatus, C[]>;

/** Groups cards into one column per status, in board order, newest number first. */
export function toColumns<C extends BoardCard>(cards: readonly C[]): Columns<C> {
  const columns = Object.fromEntries(ISSUE_STATUSES.map((s) => [s, [] as C[]])) as Columns<C>;
  for (const card of cards) columns[card.status].push(card);
  for (const status of ISSUE_STATUSES) columns[status].sort((a, b) => b.number - a.number);
  return columns;
}

/** The status one column to the left or right, or null at the board's edge. */
export function neighbourStatus(status: IssueStatus, step: -1 | 1): IssueStatus | null {
  return ISSUE_STATUSES[ISSUE_STATUSES.indexOf(status) + step] ?? null;
}

/** The cards with one moved to a new status; the same array when nothing changes. */
export function moveCard<C extends BoardCard>(
  cards: readonly C[],
  id: string,
  status: IssueStatus,
): readonly C[] {
  const card = cards.find((c) => c.id === id);
  if (!card || card.status === status) return cards;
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

/** Column counts after one card moves from one status to another. */
export function shiftCount(
  counts: Readonly<Record<IssueStatus, number>>,
  from: IssueStatus,
  to: IssueStatus,
): Record<IssueStatus, number> {
  if (from === to) return { ...counts };
  return { ...counts, [from]: Math.max(0, counts[from] - 1), [to]: counts[to] + 1 };
}

import { describe, expect, test } from 'bun:test';
import { moveCard, neighbourStatus, settleMove, shiftCount, toColumns } from './board.ts';

const card = (id: string, status: 'todo' | 'done' | 'triage', number: number) => ({
  id,
  status,
  version: 1,
  number,
});

describe('board', () => {
  test('groups cards into every status column, newest first', () => {
    const columns = toColumns([card('a', 'todo', 1), card('b', 'todo', 3), card('c', 'done', 2)]);
    expect(Object.keys(columns)).toEqual([
      'triage',
      'backlog',
      'todo',
      'in_progress',
      'in_review',
      'done',
      'canceled',
    ]);
    expect(columns.todo.map((c) => c.id)).toEqual(['b', 'a']);
    expect(columns.done.map((c) => c.id)).toEqual(['c']);
    expect(columns.backlog).toEqual([]);
  });

  test('neighbour status stops at the board edges', () => {
    expect(neighbourStatus('todo', 1)).toBe('in_progress');
    expect(neighbourStatus('todo', -1)).toBe('backlog');
    expect(neighbourStatus('triage', -1)).toBeNull();
    expect(neighbourStatus('canceled', 1)).toBeNull();
  });

  test('moving a card changes only that card, and a no-op move keeps the array', () => {
    const cards = [card('a', 'todo', 1), card('b', 'todo', 2)];
    const moved = moveCard(cards, 'a', 'done');
    expect(moved.map((c) => c.status)).toEqual(['done', 'todo']);
    expect(moveCard(cards, 'a', 'todo')).toBe(cards);
    expect(moveCard(cards, 'missing', 'done')).toBe(cards);
  });

  test('a confirmed move keeps the new status and takes the server version', () => {
    const before = card('a', 'todo', 1);
    const moved = moveCard([before], 'a', 'done');
    expect(settleMove(moved, before, { kind: 'moved', version: 2 })).toEqual([
      { ...before, status: 'done', version: 2 },
    ]);
  });

  test('a conflicting or failed move puts the card back', () => {
    const before = card('a', 'todo', 1);
    const moved = moveCard([before], 'a', 'done');
    expect(settleMove(moved, before, { kind: 'conflict', message: 'stale' })).toEqual([before]);
    expect(settleMove(moved, before, { kind: 'failed', message: 'offline' })).toEqual([before]);
  });

  test('a move takes one from the old column count and adds one to the new', () => {
    const counts = {
      triage: 0,
      backlog: 4,
      todo: 30,
      in_progress: 1,
      in_review: 0,
      done: 200,
      canceled: 0,
    };
    const moved = shiftCount(counts, 'todo', 'done');
    expect(moved.todo).toBe(29);
    expect(moved.done).toBe(201);
    expect(counts.todo).toBe(30);
    expect(shiftCount(moved, 'done', 'todo')).toEqual(counts);
    expect(shiftCount(counts, 'todo', 'todo')).toEqual(counts);
  });
});

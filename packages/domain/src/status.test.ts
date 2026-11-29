import { describe, expect, test } from 'bun:test';
import {
  boardOrder,
  closeReasonOf,
  DEFAULT_STATUSES,
  isClosedCategory,
  REQUIRED_CATEGORIES,
  removalProblem,
  reorderStatus,
  STATUS_CATEGORIES,
  StatusName,
  statusForSyncState,
  syncStateOf,
  toWorkflow,
} from './status.ts';
import { statusNamed, testStatuses, testWorkflow } from './testing.ts';

describe('categories', () => {
  test('only completed and canceled are closed', () => {
    expect(STATUS_CATEGORIES.filter(isClosedCategory)).toEqual(['completed', 'canceled']);
  });

  test('a new project gets one status per category, named as before', () => {
    expect(DEFAULT_STATUSES.map((s) => s.category)).toEqual([...STATUS_CATEGORIES]);
    expect(DEFAULT_STATUSES.map((s) => s.name)).toEqual([
      'Triage',
      'Backlog',
      'Todo',
      'In progress',
      'In review',
      'Done',
      'Canceled',
    ]);
  });
});

describe('StatusName', () => {
  test('rejects commas, which separate statuses in list filters', () => {
    expect(StatusName.safeParse('Blocked, waiting').success).toBe(false);
    expect(StatusName.safeParse('  QA  ').data).toBe('QA');
  });
});

describe('boardOrder', () => {
  test('sorts by category, then by position within the category', () => {
    const statuses = testStatuses([
      { name: 'QA', category: 'review' },
      { name: 'Ready', category: 'unstarted' },
    ]);
    const shuffled = [...statuses].reverse();
    expect(boardOrder(shuffled).map((s) => s.name)).toEqual([
      'Triage',
      'Backlog',
      'Todo',
      'Ready',
      'In progress',
      'In review',
      'QA',
      'Done',
      'Canceled',
    ]);
  });
});

describe('toWorkflow', () => {
  test("each category's default is its first status by position", () => {
    const statuses = testStatuses([{ name: 'QA', category: 'review' }]);
    const qa = statusNamed(statuses, 'QA');
    const moved = statuses.map((s) => (s.id === qa.id ? { ...s, position: -1 } : s));
    expect(toWorkflow(statuses).defaults.review?.name).toBe('In review');
    expect(toWorkflow(moved).defaults.review?.name).toBe('QA');
  });

  test('started and review may be empty; the other categories may not', () => {
    const workflow = testWorkflow([], { without: ['In progress', 'In review'] });
    expect(workflow.defaults.started).toBeUndefined();
    expect(workflow.defaults.review).toBeUndefined();
    for (const name of ['Triage', 'Backlog', 'Todo', 'Done', 'Canceled']) {
      expect(() => testWorkflow([], { without: [name] })).toThrow(/has no status in/);
    }
  });
});

describe('statusForSyncState', () => {
  const workflow = testWorkflow([
    { name: 'Shipped', category: 'completed' },
    { name: 'Ready', category: 'unstarted' },
  ]);
  const named = (name: string) => statusNamed(workflow.statuses, name);

  test('closed categories sync as closed and the rest as open', () => {
    for (const status of workflow.statuses) {
      expect(syncStateOf(status)).toBe(isClosedCategory(status.category) ? 'closed' : 'open');
    }
  });

  test('closing moves an open issue to the completed default and keeps a closed one', () => {
    expect(statusForSyncState(workflow, 'closed', named('In progress'))).toBe(named('Done'));
    expect(statusForSyncState(workflow, 'closed', named('Ready'))).toBe(named('Done'));
    expect(statusForSyncState(workflow, 'closed', named('Canceled'))).toEqual(named('Canceled'));
    expect(statusForSyncState(workflow, 'closed', named('Shipped'))).toEqual(named('Shipped'));
  });

  test('reopening moves a closed issue to the unstarted default and keeps an open one', () => {
    expect(statusForSyncState(workflow, 'open', named('Done'))).toBe(named('Todo'));
    expect(statusForSyncState(workflow, 'open', named('Shipped'))).toBe(named('Todo'));
    expect(statusForSyncState(workflow, 'open', named('In review'))).toEqual(named('In review'));
    expect(statusForSyncState(workflow, 'open', named('Ready'))).toEqual(named('Ready'));
  });

  test('a close as not planned moves the issue to the canceled default', () => {
    expect(statusForSyncState(workflow, 'closed', named('In progress'), 'not_planned')).toBe(
      named('Canceled'),
    );
    expect(statusForSyncState(workflow, 'closed', named('Done'), 'not_planned')).toBe(
      named('Canceled'),
    );
  });

  test('a close as completed moves a canceled issue to the completed default', () => {
    expect(statusForSyncState(workflow, 'closed', named('Canceled'), 'completed')).toBe(
      named('Done'),
    );
    expect(statusForSyncState(workflow, 'closed', named('Shipped'), 'completed')).toEqual(
      named('Shipped'),
    );
  });

  test('the close reason comes from the status category', () => {
    expect(closeReasonOf(named('Shipped'))).toBe('completed');
    expect(closeReasonOf(named('Canceled'))).toBe('not_planned');
    expect(closeReasonOf(named('In review'))).toBeNull();
  });

  test('a renamed default is still the one sync picks', () => {
    const renamed = toWorkflow(
      workflow.statuses.map((s) => (s.name === 'Todo' ? { ...s, name: 'Up next' } : s)),
    );
    expect(statusForSyncState(renamed, 'open', named('Done')).name).toBe('Up next');
  });
});

describe('removalProblem', () => {
  const statuses = testStatuses([{ name: 'QA', category: 'review' }]);
  const id = (name: string) => statusNamed(statuses, name).id;

  test('the last status of a required category cannot be removed', () => {
    for (const category of REQUIRED_CATEGORIES) {
      const only = statuses.find((s) => s.category === category);
      if (!only) throw new Error(`no ${category} status`);
      expect(removalProblem(statuses, only.id, 0, null)).toMatch(/is the last/);
    }
  });

  test('the last started or review status can be removed', () => {
    expect(removalProblem(statuses, id('In progress'), 0, null)).toBeNull();
    const withoutQa = statuses.filter((s) => s.name !== 'QA');
    expect(removalProblem(withoutQa, id('In review'), 0, null)).toBeNull();
  });

  test('a status with issues needs a different replacement in the same project', () => {
    expect(removalProblem(statuses, id('QA'), 0, null)).toBeNull();
    expect(removalProblem(statuses, id('QA'), 2, null)).toMatch(/2 issues are in QA/);
    expect(removalProblem(statuses, id('QA'), 1, id('QA'))).toMatch(/different status/);
    expect(removalProblem(statuses, id('QA'), 1, id('Done'))).toBeNull();
    const elsewhere = testStatuses()[0]?.id ?? id('QA');
    const foreign = statuses.filter((s) => s.id !== elsewhere);
    expect(removalProblem(foreign, id('QA'), 1, elsewhere)).toMatch(/same project/);
  });
});

describe('reorderStatus', () => {
  const statuses = testStatuses([
    { name: 'QA', category: 'review' },
    { name: 'Design review', category: 'review' },
  ]);
  const id = (name: string) => statusNamed(statuses, name).id;
  const names = (moves: { id: string; position: number }[]) =>
    moves
      .sort((a, b) => a.position - b.position)
      .map((m) => statuses.find((s) => s.id === m.id)?.name);

  test('moves a status within its category and renumbers only that category', () => {
    const moves = reorderStatus(statuses, id('Design review'), 0);
    expect(names(moves)).toEqual(['Design review', 'In review', 'QA']);
    expect(moves.map((m) => m.position).sort()).toEqual([0, 1, 2]);
  });

  test('an index past either end clamps', () => {
    expect(names(reorderStatus(statuses, id('In review'), 99))).toEqual([
      'QA',
      'Design review',
      'In review',
    ]);
    expect(names(reorderStatus(statuses, id('QA'), -5))).toEqual([
      'QA',
      'In review',
      'Design review',
    ]);
  });
});

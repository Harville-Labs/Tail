import { describe, expect, test } from 'bun:test';
import {
  isBlocked,
  issueRef,
  normalizeRefs,
  parentProblem,
  parseIssueRef,
  relationProblem,
  sideFor,
  storedRelation,
} from './hierarchy.ts';
import { IssueId, ProjectId } from './ids.ts';

const issue = (n: number) =>
  IssueId.parse(`0193a0d2-0000-7000-8000-${String(n).padStart(12, '0')}`);
const project = ProjectId.parse('0193a0d2-0000-7000-8000-0000000000aa');
const other = ProjectId.parse('0193a0d2-0000-7000-8000-0000000000bb');

describe('parentProblem', () => {
  const at = (id: IssueId, projectId = project) => ({ id, projectId });

  test('allows a parent in the same project that is not below the child', () => {
    expect(
      parentProblem({ child: at(issue(1)), parent: at(issue(2)), parentAncestors: [issue(3)] }),
    ).toBeNull();
  });

  test('refuses an issue as its own parent', () => {
    expect(parentProblem({ child: at(issue(1)), parent: at(issue(1)), parentAncestors: [] })).toBe(
      'An issue cannot be its own parent.',
    );
  });

  test('refuses a parent in another project', () => {
    expect(
      parentProblem({ child: at(issue(1)), parent: at(issue(2), other), parentAncestors: [] }),
    ).toMatch(/same project/);
  });

  test('refuses a parent that is a direct child, since that makes a two-issue loop', () => {
    expect(
      parentProblem({ child: at(issue(1)), parent: at(issue(2)), parentAncestors: [issue(1)] }),
    ).toMatch(/loop/);
  });

  test('refuses a parent anywhere below the child, however deep', () => {
    const chain = [issue(5), issue(4), issue(3), issue(1), issue(9)];
    expect(
      parentProblem({ child: at(issue(1)), parent: at(issue(6)), parentAncestors: chain }),
    ).toMatch(/loop/);
  });
});

describe('relations', () => {
  test('each side names the stored row it reads', () => {
    expect(storedRelation('blocks', issue(1), issue(2))).toEqual({
      from: issue(1),
      to: issue(2),
      kind: 'blocks',
    });
    expect(storedRelation('blocked_by', issue(1), issue(2))).toEqual({
      from: issue(2),
      to: issue(1),
      kind: 'blocks',
    });
    expect(storedRelation('duplicate_of', issue(1), issue(2)).kind).toBe('duplicates');
    expect(storedRelation('duplicated_by', issue(1), issue(2)).from).toBe(issue(2));
  });

  test('a stored row reads as its reverse from the other end', () => {
    expect(sideFor('blocks', true)).toBe('blocks');
    expect(sideFor('blocks', false)).toBe('blocked_by');
    expect(sideFor('duplicates', true)).toBe('duplicate_of');
    expect(sideFor('duplicates', false)).toBe('duplicated_by');
  });

  test('refuses relating an issue to itself', () => {
    expect(
      relationProblem({ from: issue(1), to: issue(1), kind: 'blocks', fromDuplicates: null }),
    ).toMatch(/itself/);
  });

  test('an issue duplicates at most one other issue', () => {
    const input = { from: issue(1), to: issue(2), kind: 'duplicates' as const };
    expect(relationProblem({ ...input, fromDuplicates: null })).toBeNull();
    expect(relationProblem({ ...input, fromDuplicates: issue(2) })).toBeNull();
    expect(relationProblem({ ...input, fromDuplicates: issue(3) })).toMatch(/only one/);
  });

  test('an issue is blocked while any blocker is open', () => {
    expect(isBlocked([])).toBe(false);
    expect(isBlocked([{ category: 'completed' }, { category: 'canceled' }])).toBe(false);
    expect(isBlocked([{ category: 'completed' }, { category: 'backlog' }])).toBe(true);
  });
});

describe('issue references', () => {
  test('are lowercase repository paths and numbers', () => {
    expect(issueRef('Acme/App', 12)).toBe('acme/app#12');
    expect(issueRef('group/sub/Project', 3)).toBe('group/sub/project#3');
  });

  test('parse back into a path and number, and refuse anything else', () => {
    expect(parseIssueRef('group/sub/project#3')).toEqual({ repo: 'group/sub/project', number: 3 });
    expect(parseIssueRef('#3')).toBeNull();
    expect(parseIssueRef('acme/app#0')).toBeNull();
    expect(parseIssueRef('acme/app')).toBeNull();
  });

  test('normalize to a sorted set', () => {
    expect(normalizeRefs(['b/c#2', 'A/b#1', 'a/b#1'])).toEqual(['a/b#1', 'b/c#2']);
  });
});

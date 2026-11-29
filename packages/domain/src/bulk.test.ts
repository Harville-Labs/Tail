import { describe, expect, test } from 'bun:test';
import {
  BulkChanges,
  type BulkFields,
  describeBulkChange,
  describeBulkResult,
  groupRecipients,
  isEmptyDiff,
  nextLabels,
  planIssue,
  undoChanges,
} from './bulk.ts';
import { IssueId, LabelId, MilestoneId, StatusId, UserId } from './ids.ts';
import { INBOX_REASONS } from './inbox.ts';

const id = (n: number) => `0193a0d2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const TODO = StatusId.parse(id(1));
const DONE = StatusId.parse(id(2));
const BUG = LabelId.parse(id(3));
const UI = LabelId.parse(id(4));
const ADA = UserId.parse(id(5));
const BEA = UserId.parse(id(6));
const V1 = MilestoneId.parse(id(7));

const issue: BulkFields = {
  statusId: TODO,
  priority: 'low',
  type: 'bug',
  assigneeId: ADA,
  labelIds: [BUG],
  milestoneId: null,
  dueDate: null,
  estimate: 2,
  parentId: null,
  cycleId: null,
};

describe('planIssue', () => {
  test('lists only the fields that change, with their old and new values', () => {
    expect(planIssue(issue, { statusId: DONE, priority: 'low', milestoneId: V1 })).toEqual({
      statusId: { from: TODO, to: DONE },
      milestoneId: { from: null, to: V1 },
    });
  });

  test('labels are added and removed relative to what the issue has', () => {
    expect(planIssue(issue, { addLabelIds: [BUG, UI], removeLabelIds: [] })).toEqual({
      labels: { added: [UI], removed: [] },
    });
    expect(planIssue(issue, { removeLabelIds: [BUG, UI] })).toEqual({
      labels: { added: [], removed: [BUG] },
    });
  });

  test('an issue already as asked has an empty plan', () => {
    expect(isEmptyDiff(planIssue(issue, { assigneeId: ADA, addLabelIds: [BUG] }))).toBe(true);
  });

  test('clearing a field is a change to null', () => {
    expect(planIssue(issue, { assigneeId: null, estimate: null })).toEqual({
      assigneeId: { from: ADA, to: null },
      estimate: { from: 2, to: null },
    });
  });
});

describe('undoChanges', () => {
  const diff = planIssue(issue, {
    statusId: DONE,
    assigneeId: BEA,
    addLabelIds: [UI],
    removeLabelIds: [BUG],
  });
  const after: BulkFields = { ...issue, statusId: DONE, assigneeId: BEA, labelIds: [UI] };

  test('is the inverse of the plan on an issue nobody touched since', () => {
    const undo = undoChanges(after, diff);
    expect(undo).toEqual({
      statusId: TODO,
      assigneeId: ADA,
      addLabelIds: [BUG],
      removeLabelIds: [UI],
    });
    expect(planIssue(after, undo)).toEqual({
      statusId: { from: DONE, to: TODO },
      assigneeId: { from: BEA, to: ADA },
      labels: { added: [BUG], removed: [UI] },
    });
  });

  test('leaves a field someone changed again since', () => {
    const edited: BulkFields = { ...after, assigneeId: null, labelIds: [] };
    expect(undoChanges(edited, diff)).toEqual({ statusId: TODO, addLabelIds: [BUG] });
  });

  test('touches nothing the bulk action did not change', () => {
    expect(undoChanges({ ...after, priority: 'urgent' }, diff).priority).toBeUndefined();
  });
});

test('nextLabels adds without duplicates and lets removal win', () => {
  expect(nextLabels([BUG], [BUG, UI], [UI])).toEqual([BUG]);
});

describe('BulkChanges', () => {
  test('needs at least one change', () => {
    expect(BulkChanges.safeParse({}).success).toBe(false);
    expect(BulkChanges.safeParse({ assigneeId: null }).success).toBe(true);
  });

  test('rejects fields it does not know', () => {
    expect(BulkChanges.safeParse({ title: 'x' }).success).toBe(false);
  });

  test('parentId must be an issue id', () => {
    expect(BulkChanges.safeParse({ parentId: 'TAIL-1' }).success).toBe(false);
    expect(BulkChanges.safeParse({ parentId: IssueId.parse(id(9)) }).success).toBe(true);
  });
});

describe('describeBulkResult', () => {
  test('a status move names the status and groups skip reasons', () => {
    expect(
      describeBulkResult({
        kind: 'update',
        changed: 23,
        movedTo: 'Done',
        phrases: ['status to Done'],
        skipped: ['no permission', 'no permission'],
      }),
    ).toBe('Moved 23 issues to Done; 2 skipped: no permission');
  });

  test('other changes list their phrases; mixed reasons are counted', () => {
    expect(
      describeBulkResult({
        kind: 'update',
        changed: 1,
        phrases: ['priority to High', 'added label bug'],
        skipped: ['no permission', 'not in this project'],
      }),
    ).toBe(
      'Updated 1 issue: priority to High, added label bug; 2 skipped: 1 no permission, 1 not in this project',
    );
  });

  test('delete and undo have their own verbs', () => {
    expect(describeBulkResult({ kind: 'delete', changed: 3, phrases: [], skipped: [] })).toBe(
      'Deleted 3 issues',
    );
    expect(describeBulkResult({ kind: 'undo', changed: 2, phrases: [], skipped: [] })).toBe(
      'Undid the change on 2 issues',
    );
  });
});

test('describeBulkChange summarises a bulk action for an inbox entry', () => {
  expect(describeBulkChange(23, ['status to Done'])).toBe('changed 23 issues: status to Done');
});

describe('groupRecipients', () => {
  test('one entry per person, with their strongest reason and first event', () => {
    const grouped = groupRecipients(
      [
        { eventId: 'e1', recipients: [{ userId: ADA, reason: 'watching' as const }] },
        {
          eventId: 'e2',
          recipients: [
            { userId: ADA, reason: 'assigned' as const },
            { userId: BEA, reason: 'reported' as const },
          ],
        },
      ],
      INBOX_REASONS,
    );
    expect(grouped).toEqual([
      { userId: ADA, reason: 'assigned', eventId: 'e1' },
      { userId: BEA, reason: 'reported', eventId: 'e2' },
    ]);
  });
});

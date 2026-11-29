import { describe, expect, test } from 'bun:test';
import { StatusId } from '@tail/domain';
import { parseIssueUpdate, parseNewIssue, parseRepositoryChoice } from './issue-form.ts';

const LABEL = '0190f5a0-0000-7000-8000-0000000000c1';
const USER = '0190f5a0-0000-7000-8000-0000000000a1';
const DONE = StatusId.parse('0190f5a0-0000-7000-8000-0000000000d1');

function form(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [k, v] of entries) data.append(k, v);
  return data;
}

describe('issue edit form', () => {
  test('only fields present in the form are updated', () => {
    expect(
      parseIssueUpdate(
        form([
          ['version', '3'],
          ['status', DONE],
        ]),
      ),
    ).toEqual({
      ok: true,
      update: { version: 3, status: DONE },
    });
  });

  test('an empty assignee unassigns and an empty label set clears labels', () => {
    expect(
      parseIssueUpdate(
        form([
          ['version', '1'],
          ['assigneeId', ''],
          ['labels', '1'],
        ]),
      ),
    ).toEqual({ ok: true, update: { version: 1, assigneeId: null, labelIds: [] } });
    const parsed = parseIssueUpdate(
      form([
        ['version', '1'],
        ['assigneeId', USER],
        ['labels', '1'],
        ['labelIds', LABEL],
      ]),
    );
    expect<unknown>(parsed.ok && parsed.update).toEqual({
      version: 1,
      assigneeId: USER,
      labelIds: [LABEL],
    });
  });

  test('bad values and a missing version are rejected with a message', () => {
    expect(parseIssueUpdate(form([['status', DONE]])).ok).toBe(false);
    expect(
      parseIssueUpdate(
        form([
          ['version', '1'],
          ['status', 'done'],
        ]),
      ).ok,
    ).toBe(false);
    expect(
      parseIssueUpdate(
        form([
          ['version', '1'],
          ['priority', 'huge'],
        ]),
      ),
    ).toEqual({
      ok: false,
      message: 'Choose a priority from the list.',
    });
    expect(
      parseIssueUpdate(
        form([
          ['version', '1'],
          ['assigneeId', 'bob'],
        ]),
      ).ok,
    ).toBe(false);
  });

  test('milestone, due date, and estimate are set, and an empty value removes them', () => {
    const MILESTONE = '0190f5a0-0000-7000-8000-0000000000e1';
    expect(
      parseIssueUpdate(
        form([
          ['version', '2'],
          ['milestone', MILESTONE],
          ['dueDate', '2026-12-01'],
          ['estimate', '3'],
        ]),
      ),
    ).toEqual({
      ok: true,
      update: { version: 2, milestone: MILESTONE as never, dueDate: '2026-12-01', estimate: 3 },
    });
    expect(
      parseIssueUpdate(
        form([
          ['version', '2'],
          ['milestone', ''],
          ['dueDate', ''],
          ['estimate', ''],
        ]),
      ),
    ).toEqual({ ok: true, update: { version: 2, milestone: null, dueDate: null, estimate: null } });
  });

  test('a bad due date or estimate is rejected with a message', () => {
    const one = (name: string, value: string) =>
      parseIssueUpdate(
        form([
          ['version', '1'],
          [name, value],
        ]),
      );
    expect(one('dueDate', '2026-02-30')).toEqual({
      ok: false,
      message: 'Enter the due date as a date, like 2026-12-01.',
    });
    expect(one('estimate', '2.5').ok).toBe(false);
    expect(one('estimate', '1001').ok).toBe(false);
    expect(one('milestone', 'v1.0').ok).toBe(false);
  });
});

describe('parseNewIssue', () => {
  const form = (entries: [string, string][]) => {
    const data = new FormData();
    for (const [name, value] of entries) data.append(name, value);
    return data;
  };
  const template = '0193a0d2-0000-7000-8000-000000000009';
  const label = '0193a0d2-0000-7000-8000-000000000010';

  test('reads the title, body, template, and the triage fields that are present', () => {
    expect(
      parseNewIssue(
        form([
          ['title', '[Bug] Crash'],
          ['body', '## Steps'],
          ['templateId', template],
          ['type', 'bug'],
          ['priority', 'high'],
          ['labels', '1'],
          ['labelIds', label],
        ]),
      ),
    ).toEqual({
      ok: true,
      issue: {
        title: '[Bug] Crash',
        body: '## Steps',
        templateId: template,
        type: 'bug',
        priority: 'high',
        labelIds: [label],
      } as never,
    });
  });

  test('cleared labels are sent as an empty list so they win over the template', () => {
    const parsed = parseNewIssue(
      form([
        ['title', 'X'],
        ['labels', '1'],
        ['templateId', template],
      ]),
    );
    expect(parsed.ok && parsed.issue.labelIds).toEqual([]);
  });

  test('a blank issue sends no template and no triage fields', () => {
    expect(
      parseNewIssue(
        form([
          ['title', 'X'],
          ['body', ''],
          ['templateId', ''],
        ]),
      ),
    ).toEqual({
      ok: true,
      issue: { title: 'X', body: '' },
    });
  });

  test('a template that is not an id is refused', () => {
    expect(
      parseNewIssue(
        form([
          ['title', 'X'],
          ['templateId', 'bug'],
        ]),
      ),
    ).toEqual({
      ok: false,
      message: 'Choose a template from the list.',
    });
  });
});

describe('parseRepositoryChoice', () => {
  test('no picker means the defaults, a picker with nothing checked means Tail only', () => {
    expect(parseRepositoryChoice(form([['title', 'x']]))).toBeUndefined();
    expect(parseRepositoryChoice(form([['repositoriesChosen', '1']]))).toEqual([]);
    expect(
      parseRepositoryChoice(
        form([
          ['repositoriesChosen', '1'],
          ['repositories', 'a'],
          ['repositories', 'b'],
        ]),
      ),
    ).toEqual(['a', 'b']);
  });
});

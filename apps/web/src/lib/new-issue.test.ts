import { describe, expect, test } from 'bun:test';
import { type IssueTemplate, LabelId, StatusId, TemplateId } from '@tail/domain';
import { draftFor, templateById } from './new-issue.ts';

const triage = {
  id: StatusId.parse('0193a0d2-0000-7000-8000-000000000001'),
  category: 'triage',
} as const;
const backlog = {
  id: StatusId.parse('0193a0d2-0000-7000-8000-000000000002'),
  category: 'backlog',
} as const;
const bug = LabelId.parse('0193a0d2-0000-7000-8000-000000000003');

const template: IssueTemplate = {
  id: TemplateId.parse('0193a0d2-0000-7000-8000-000000000004'),
  name: 'Bug report',
  description: '',
  titlePrefix: '[Bug] ',
  body: '## Steps',
  type: 'bug',
  priority: 'high',
  labelIds: [bug],
  statusId: backlog.id,
  position: 0,
  archived: false,
};

describe('draftFor', () => {
  test('a blank issue starts empty, as a task with no priority, in triage', () => {
    expect(draftFor(null, [backlog, triage])).toEqual({
      templateId: '',
      title: '',
      body: '',
      type: 'task',
      priority: 'none',
      statusId: triage.id,
      labelIds: [],
    });
  });

  test('a template fills the title prefix, body, type, priority, status, and labels', () => {
    expect(draftFor(template, [triage, backlog])).toEqual({
      templateId: template.id,
      title: '[Bug] ',
      body: '## Steps',
      type: 'bug',
      priority: 'high',
      statusId: backlog.id,
      labelIds: [bug],
    });
  });

  test('fields a template leaves unset take the project defaults', () => {
    const plain = { ...template, type: null, priority: null, statusId: null, labelIds: [] };
    expect(draftFor(plain, [triage])).toMatchObject({
      type: 'task',
      priority: 'none',
      statusId: triage.id,
      labelIds: [],
    });
  });
});

test('a template choice resolves to its template, or null for blank or unknown', () => {
  const templates = [{ id: 'a' }, { id: 'b' }];
  expect(templateById(templates, 'b')).toEqual({ id: 'b' });
  expect(templateById(templates, '')).toBeNull();
  expect(templateById(templates, 'gone')).toBeNull();
});

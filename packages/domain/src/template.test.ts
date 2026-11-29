import { describe, expect, test } from 'bun:test';
import { LabelId, StatusId } from './ids.ts';
import { applyTemplate, type TemplateDefaults } from './template.ts';

const bug = LabelId.parse('0193a0d2-0000-7000-8000-000000000011');
const ui = LabelId.parse('0193a0d2-0000-7000-8000-000000000012');
const backlog = StatusId.parse('0193a0d2-0000-7000-8000-000000000021');

const crash = { title: 'Crash' };
const template: TemplateDefaults = {
  body: '## Steps\n',
  type: 'bug',
  priority: 'high',
  labelIds: [bug],
  statusId: backlog,
};

describe('applyTemplate', () => {
  test('fills every field the caller left out', () => {
    expect(applyTemplate(template, crash)).toEqual({
      title: 'Crash',
      body: '## Steps\n',
      type: 'bug',
      priority: 'high',
      labelIds: [bug],
      status: backlog,
    });
  });

  test('explicit fields win over the template', () => {
    const given = {
      title: 'Crash',
      body: 'Already written',
      type: 'feature' as const,
      priority: 'none' as const,
      labelIds: [ui],
      status: 'Todo',
    };
    const applied = applyTemplate(template, given);
    expect(applied).toEqual({
      title: 'Crash',
      body: 'Already written',
      type: 'feature',
      priority: 'none',
      labelIds: [ui],
      status: 'Todo',
    });
  });

  test('an explicit empty label list clears the template labels', () => {
    expect(applyTemplate(template, { labelIds: [] }).labelIds).toEqual([]);
  });

  test('null defaults leave the project defaults in place', () => {
    const blank: TemplateDefaults = {
      body: '',
      type: null,
      priority: null,
      labelIds: [],
      statusId: null,
    };
    expect(applyTemplate(blank, { ...crash, title: 'Plain' })).toEqual({
      title: 'Plain',
      body: '',
    });
  });

  test('the title is never changed', () => {
    expect(applyTemplate(template, { ...crash, title: 'No prefix' }).title).toBe('No prefix');
  });
});

import { describe, expect, test } from 'bun:test';
import { parseTemplateForm } from './template-form.ts';

const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
const label = '0193a0d2-0000-7000-8000-000000000010';

describe('parseTemplateForm', () => {
  test('reads every field of the editor', () => {
    expect(
      parseTemplateForm(
        form([
          ['name', 'Bug report'],
          ['description', 'Something is broken'],
          ['titlePrefix', '[Bug] '],
          ['body', '## Steps'],
          ['type', 'bug'],
          ['priority', 'high'],
          ['status', 'Backlog'],
          ['labelIds', label],
        ]),
      ),
    ).toEqual({
      ok: true,
      fields: {
        name: 'Bug report',
        description: 'Something is broken',
        titlePrefix: '[Bug] ',
        body: '## Steps',
        type: 'bug',
        priority: 'high',
        status: 'Backlog',
        labelIds: [label] as never,
      },
    });
  });

  test('empty choices leave the project defaults', () => {
    const parsed = parseTemplateForm(
      form([
        ['name', 'Plain'],
        ['type', ''],
        ['priority', ''],
      ]),
    );
    expect(parsed).toMatchObject({
      ok: true,
      fields: { type: null, priority: null, status: null, labelIds: [] },
    });
  });

  test('a type or priority that is not on the list is refused', () => {
    expect(parseTemplateForm(form([['type', 'epic']]))).toEqual({
      ok: false,
      message: 'Choose a type from the list.',
    });
    expect(parseTemplateForm(form([['priority', 'p0']]))).toEqual({
      ok: false,
      message: 'Choose a priority from the list.',
    });
  });
});

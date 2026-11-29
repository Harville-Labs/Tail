import { describe, expect, test } from 'bun:test';
import {
  issueFormToMarkdown,
  parseMarkdownTemplate,
  parseTemplateFile,
} from './issue-template-files.ts';

const md = (text: string, path = '.github/ISSUE_TEMPLATE/bug_report.md') => ({ path, text });

describe('parseMarkdownTemplate', () => {
  test('reads name, about, title, and comma-separated labels from the front matter', () => {
    const result = parseMarkdownTemplate(
      md(
        "---\nname: Bug report\nabout: Something is broken\ntitle: '[Bug] '\nlabels: bug, needs triage\nassignees: ''\n---\n\n## Steps\n\n1. \n",
      ),
    );
    expect(result).toEqual({
      ok: true,
      template: {
        path: '.github/ISSUE_TEMPLATE/bug_report.md',
        kind: 'markdown',
        name: 'Bug report',
        description: 'Something is broken',
        titlePrefix: '[Bug] ',
        body: '## Steps\n\n1. \n',
        labels: ['bug', 'needs triage'],
      },
    });
  });

  test('accepts labels as a YAML list', () => {
    const result = parseMarkdownTemplate(
      md('---\nname: Idea\nlabels:\n  - feature\n  - ux\n---\nBody'),
    );
    expect(result.ok && result.template.labels).toEqual(['feature', 'ux']);
  });

  test('a file with no front matter is named after the file, as GitLab templates are', () => {
    const result = parseMarkdownTemplate(md('## Summary\n', '.gitlab/issue_templates/Bug.md'));
    expect(result).toMatchObject({
      ok: true,
      template: { name: 'Bug', description: '', titlePrefix: '', body: '## Summary\n', labels: [] },
    });
  });

  test('front matter with no closing fence is reported', () => {
    expect(parseMarkdownTemplate(md('---\nname: Broken\n\nBody'))).toEqual({
      ok: false,
      path: '.github/ISSUE_TEMPLATE/bug_report.md',
      message: 'The front matter has no closing ---.',
    });
  });

  test('YAML that does not parse is reported with the parser message', () => {
    const result = parseMarkdownTemplate(md('---\nname: [unclosed\n---\nBody'));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toStartWith('The YAML could not be read:');
  });

  test('front matter that is a list rather than keys is reported', () => {
    expect(parseMarkdownTemplate(md('---\n- one\n- two\n---\nBody'))).toMatchObject({
      ok: false,
      message: 'The front matter is not a set of keys.',
    });
  });

  test('a name that is not text is reported with the key it is under', () => {
    const result = parseMarkdownTemplate(md('---\nname:\n  nested: true\n---\nBody'));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toStartWith('name:');
  });

  test('labels that are neither text nor a list are reported', () => {
    const result = parseMarkdownTemplate(md('---\nname: X\nlabels: 3\n---\nBody'));
    expect(!result.ok && result.message).toStartWith('labels:');
  });
});

const FORM = `
name: Bug form
description: File a bug report
title: "[Bug]: "
labels: ["bug", "triage"]
body:
  - type: markdown
    attributes:
      value: Thanks for taking the time.
  - type: input
    id: contact
    attributes:
      label: Contact details
      description: How can we get in touch?
      placeholder: ex. email@example.com
  - type: textarea
    attributes:
      label: What happened?
      value: "A bug happened!"
    validations:
      required: true
  - type: dropdown
    attributes:
      label: Version
      options:
        - 1.0.2 (Default)
        - 1.0.3 (Edge)
  - type: checkboxes
    attributes:
      label: Code of Conduct
      options:
        - label: I agree to follow this project's Code of Conduct
          required: true
`;

describe('issueFormToMarkdown', () => {
  test('turns each field into a heading with its description, choices, and checkboxes', () => {
    const result = issueFormToMarkdown({ path: '.github/ISSUE_TEMPLATE/bug.yml', text: FORM });
    expect(result).toEqual({
      ok: true,
      template: {
        path: '.github/ISSUE_TEMPLATE/bug.yml',
        kind: 'form',
        name: 'Bug form',
        description: 'File a bug report',
        titlePrefix: '[Bug]: ',
        labels: ['bug', 'triage'],
        body: [
          'Thanks for taking the time.',
          '### Contact details\n\nHow can we get in touch?',
          '### What happened?\n\nA bug happened!',
          '### Version\n\n- 1.0.2 (Default)\n- 1.0.3 (Edge)',
          "### Code of Conduct\n\n- [ ] I agree to follow this project's Code of Conduct",
        ]
          .join('\n\n')
          .concat('\n'),
      },
    });
  });

  test('a form without a body is reported', () => {
    const result = issueFormToMarkdown({
      path: 'f.yml',
      text: 'name: Empty\ndescription: Nothing',
    });
    expect(!result.ok && result.message).toStartWith('body:');
  });

  test('a file that is not a form at all is reported', () => {
    const result = issueFormToMarkdown({ path: 'f.yml', text: 'just a string' });
    expect(result.ok).toBe(false);
  });
});

test('parseTemplateFile reads .yml and .yaml as forms and anything else as Markdown', () => {
  const form = 'name: F\ndescription: D\nbody:\n  - type: input\n    attributes:\n      label: L\n';
  expect(parseTemplateFile({ path: 'a.yaml', text: form })).toMatchObject({
    ok: true,
    template: { kind: 'form' },
  });
  expect(parseTemplateFile({ path: 'a.md', text: 'Body' })).toMatchObject({
    ok: true,
    template: { kind: 'markdown', name: 'a' },
  });
});

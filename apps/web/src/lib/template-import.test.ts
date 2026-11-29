import { describe, expect, test } from 'bun:test';
import { importLabel, importSummary } from './template-import.ts';

describe('importLabel', () => {
  test('names the one provider, or says repository for both, or hides the button', () => {
    expect(importLabel(['github'])).toBe('Import from GitHub');
    expect(importLabel(['gitlab'])).toBe('Import from GitLab');
    expect(importLabel(['github', 'gitlab'])).toBe('Import from a repository');
    expect(importLabel([])).toBeNull();
  });
});

describe('importSummary', () => {
  test('lists what was imported, skipped, created, and left off', () => {
    expect(
      importSummary({
        imported: [{ name: 'Bug report' }, { name: 'Feature request' }],
        skipped: [
          { path: '.github/ISSUE_TEMPLATE/old.md', reason: 'A template named "Old" exists.' },
        ],
        createdLabels: [],
        droppedLabels: ['needs-triage'],
      }),
    ).toEqual([
      'Imported 2 templates: Bug report, Feature request.',
      'Skipped .github/ISSUE_TEMPLATE/old.md: A template named "Old" exists.',
      "Left off labels the project doesn't have: needs-triage.",
    ]);
  });

  test('one template, with labels created', () => {
    expect(
      importSummary({
        imported: [{ name: 'Bug' }],
        skipped: [],
        createdLabels: ['bug'],
        droppedLabels: [],
      }),
    ).toEqual(['Imported 1 template: Bug.', 'Created labels: bug.']);
  });
});

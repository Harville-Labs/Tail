import { describe, expect, test } from 'bun:test';
import { describeCopy, type PlannedCopy } from './delete-plan.ts';

const copy = (patch: Partial<PlannedCopy> = {}): PlannedCopy => ({
  issueKey: 'TAIL-3',
  provider: 'github',
  repo: 'acme/app',
  externalNumber: 12,
  outcome: 'delete',
  waits: false,
  ...patch,
});

describe('describeCopy', () => {
  test('a copy Tail will try to delete says what happens if the provider refuses', () => {
    expect(describeCopy(copy())).toBe(
      'Deletes acme/app#12 on GitHub. If GitHub refuses the Tail app, Tail closes it as not planned with a comment instead.',
    );
    expect(describeCopy(copy({ provider: 'gitlab', repo: 'acme/web' }))).toBe(
      'Deletes acme/web#12 on GitLab. If GitLab refuses Tail’s token, Tail closes it with a comment instead.',
    );
  });

  test('a copy in a repository that refused deletes says it will be closed', () => {
    expect(describeCopy(copy({ outcome: 'close' }))).toBe(
      'GitHub does not let the Tail app delete issues, so acme/app#12 will be closed as not planned with a comment.',
    );
  });

  test('a paused repository waits, and a list of several issues names each', () => {
    expect(describeCopy(copy({ waits: true }), true)).toBe(
      'TAIL-3: Deletes acme/app#12 on GitHub. If GitHub refuses the Tail app, Tail closes it as not planned with a comment instead. Sync with acme/app is paused or stopped, so this happens once it resumes.',
    );
  });
});

import { describe, expect, test } from 'bun:test';
import { setupDue } from './setup.ts';

const fresh = { instanceRole: 'admin', projects: 0, integrations: 0, dismissed: false } as const;

describe('first-run setup', () => {
  test('is due for an admin on an instance with nothing in it', () => {
    expect(setupDue(fresh)).toBe(true);
  });

  test('is never due for someone who is not an admin', () => {
    expect(setupDue({ ...fresh, instanceRole: 'user' })).toBe(false);
  });

  test('stops once a project or an integration exists', () => {
    expect(setupDue({ ...fresh, projects: 1 })).toBe(false);
    expect(setupDue({ ...fresh, integrations: 1 })).toBe(false);
  });

  test('stops for an admin who skipped it', () => {
    expect(setupDue({ ...fresh, dismissed: true })).toBe(false);
  });
});

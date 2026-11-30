import { describe, expect, test } from 'bun:test';
import { accountPromptDue, localPath, relevantLinkTargets } from './account-prompt.ts';

const GITHUB = { provider: 'github', baseUrl: 'https://api.github.com' } as const;
const GITLAB = { provider: 'gitlab', baseUrl: 'https://gitlab.example' } as const;
const OTHER_GITLAB = { provider: 'gitlab', baseUrl: 'https://gitlab.com' } as const;

describe('relevantLinkTargets', () => {
  test('GitHub counts only when the instance has a GitHub App', () => {
    const integrations = [{ ...GITHUB, status: 'active' as const }];
    expect(relevantLinkTargets({ githubAppApiUrl: null, integrations })).toEqual([]);
    expect(
      relevantLinkTargets({ githubAppApiUrl: 'https://api.github.com', integrations }),
    ).toEqual([GITHUB]);
  });

  test('a GitHub integration on another GitHub than the app does not count', () => {
    expect(
      relevantLinkTargets({
        githubAppApiUrl: 'https://ghe.example/api/v3',
        integrations: [{ ...GITHUB, status: 'active' }],
      }),
    ).toEqual([]);
  });

  test('each GitLab host is its own target, listed once', () => {
    expect(
      relevantLinkTargets({
        githubAppApiUrl: null,
        integrations: [
          { ...GITLAB, status: 'active' },
          { ...GITLAB, status: 'active' },
          { ...OTHER_GITLAB, status: 'error' },
        ],
      }),
    ).toEqual([OTHER_GITLAB, GITLAB]);
  });

  test('paused integrations make nothing relevant', () => {
    expect(
      relevantLinkTargets({
        githubAppApiUrl: 'https://api.github.com',
        integrations: [
          { ...GITHUB, status: 'paused' },
          { ...GITLAB, status: 'paused' },
        ],
      }),
    ).toEqual([]);
  });

  test('no projects with integrations means nothing to link', () => {
    expect(
      relevantLinkTargets({ githubAppApiUrl: 'https://api.github.com', integrations: [] }),
    ).toEqual([]);
  });
});

describe('accountPromptDue', () => {
  test('prompts when a relevant provider is unlinked and never skipped', () => {
    expect(accountPromptDue({ relevant: [GITHUB], linked: [], dismissed: [] })).toBe(true);
  });

  test('does not prompt once every relevant provider is linked', () => {
    expect(
      accountPromptDue({ relevant: [GITHUB, GITLAB], linked: [GITHUB, GITLAB], dismissed: [] }),
    ).toBe(false);
  });

  test('does not prompt with nothing relevant', () => {
    expect(accountPromptDue({ relevant: [], linked: [], dismissed: [] })).toBe(false);
  });

  test('skipping stops the prompt for the providers relevant then', () => {
    expect(
      accountPromptDue({
        relevant: [GITHUB],
        linked: [],
        dismissed: ['github https://api.github.com'],
      }),
    ).toBe(false);
  });

  test('a provider that becomes relevant after skipping prompts again', () => {
    expect(
      accountPromptDue({
        relevant: [GITHUB, GITLAB],
        linked: [],
        dismissed: ['github https://api.github.com'],
      }),
    ).toBe(true);
  });

  test('a link on a provider that is no longer relevant does not matter', () => {
    expect(accountPromptDue({ relevant: [GITLAB], linked: [GITHUB], dismissed: [] })).toBe(true);
  });
});

describe('localPath', () => {
  test('keeps a path with its query, so a deep link survives the detour', () => {
    expect(localPath('/projects/WA/issues/7?tab=activity', '/projects')).toBe(
      '/projects/WA/issues/7?tab=activity',
    );
  });

  test('refuses other origins and protocol-relative paths', () => {
    for (const value of [
      'https://evil.example/x',
      '//evil.example/x',
      '/\\evil.example',
      'x',
      '',
    ]) {
      expect(localPath(value, '/projects')).toBe('/projects');
    }
    expect(localPath(null, '/projects')).toBe('/projects');
  });
});

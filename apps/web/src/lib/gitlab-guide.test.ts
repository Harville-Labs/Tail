import { describe, expect, test } from 'bun:test';
import { gitlabBase, gitlabGuideLinks, isGitLabCom } from './gitlab-guide.ts';

describe('GitLab service account guide', () => {
  test('links point at GitLab.com until a URL is typed', () => {
    expect(gitlabBase('')).toBe('https://gitlab.com');
    expect(gitlabBase('not a url')).toBe('https://gitlab.com');
    expect(isGitLabCom('https://gitlab.com/')).toBe(true);
    expect(gitlabGuideLinks('', '').personalTokens).toBe(
      'https://gitlab.com/-/user_settings/personal_access_tokens',
    );
  });

  test('a self-managed URL and a project path give links into that project', () => {
    expect(gitlabGuideLinks('https://git.acme.test/', 'platform/web-app')).toEqual({
      newUser: 'https://git.acme.test/admin/users/new',
      personalTokens: 'https://git.acme.test/-/user_settings/personal_access_tokens',
      projectTokens: 'https://git.acme.test/platform/web-app/-/settings/access_tokens',
      projectMembers: 'https://git.acme.test/platform/web-app/-/project_members',
    });
    expect(isGitLabCom('https://git.acme.test')).toBe(false);
  });

  test('a half-typed project path gives no project links', () => {
    expect(gitlabGuideLinks('', 'platform').projectTokens).toBeNull();
    expect(gitlabGuideLinks('javascript:alert(1)', 'a/b').projectTokens).toBe(
      'https://gitlab.com/a/b/-/settings/access_tokens',
    );
  });
});

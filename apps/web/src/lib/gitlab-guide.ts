const GITLAB_COM = 'https://gitlab.com';

export type GitLabGuideLinks = {
  /** Where an administrator adds a regular user. */
  newUser: string;
  /** Where the signed-in account creates a personal access token. */
  personalTokens: string;
  /** The project's access tokens, when the project path is known. */
  projectTokens: string | null;
  /** The project's members, where the account gets its role. */
  projectMembers: string | null;
};

/** The GitLab base URL as typed, or GitLab.com when the field is empty or not a URL. */
export function gitlabBase(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, '');
  if (!trimmed) return GITLAB_COM;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' || url.protocol === 'http:' ? trimmed : GITLAB_COM;
  } catch {
    return GITLAB_COM;
  }
}

/** Links for the service account guide, built from the GitLab the person is connecting. */
export function gitlabGuideLinks(baseUrl: string, projectPath: string): GitLabGuideLinks {
  const base = gitlabBase(baseUrl);
  const path = projectPath.trim().replace(/^\/+|\/+$/g, '');
  const project = /^[\w.-]+(\/[\w.-]+)+$/.test(path) ? `${base}/${path}` : null;
  return {
    newUser: `${base}/admin/users/new`,
    personalTokens: `${base}/-/user_settings/personal_access_tokens`,
    projectTokens: project && `${project}/-/settings/access_tokens`,
    projectMembers: project && `${project}/-/project_members`,
  };
}

export const isGitLabCom = (baseUrl: string) => gitlabBase(baseUrl) === GITLAB_COM;

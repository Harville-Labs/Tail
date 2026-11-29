import { z } from 'zod';
import { gitlabApi } from './gitlab-api.ts';
import { ProviderError } from './types.ts';

/** GitLab's role access levels. */
export const GITLAB_ROLES = {
  10: 'Guest',
  15: 'Planner',
  20: 'Reporter',
  30: 'Developer',
  40: 'Maintainer',
  50: 'Owner',
} as const;

/** Editing issues, labels, and state needs Planner; adding and checking the webhook, Maintainer. */
export const GITLAB_SYNC_LEVEL = 15;
export const GITLAB_WEBHOOK_LEVEL = 40;

const User = z.object({ username: z.string(), name: z.string() });
const Access = z.object({ access_level: z.number().int() }).nullish();
const Project = z.object({
  path_with_namespace: z.string(),
  name_with_namespace: z.string(),
  web_url: z.string(),
  permissions: z.object({ project_access: Access, group_access: Access }).nullish(),
});

export type GitLabProject = {
  path: string;
  name: string;
  url: string;
  accessLevel: number;
  role: string;
};

export type GitLabAccount = { username: string; name: string; projects: GitLabProject[] };

export const roleName = (level: number) =>
  GITLAB_ROLES[level as keyof typeof GITLAB_ROLES] ?? `level ${level}`;

function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new ProviderError(
    'invalid',
    'GitLab returned an unexpected response. Is this a GitLab URL?',
  );
}

/**
 * Who a token signs in as and the projects it can sync, up to the 100 most recently active.
 * Throws `ProviderError` with kind `auth` when GitLab refuses the token.
 */
export async function readGitLabAccount(input: {
  fetch: typeof fetch;
  baseUrl: string;
  token: string;
}): Promise<GitLabAccount> {
  const api = gitlabApi(input.fetch, {
    baseUrl: input.baseUrl,
    repo: null,
    auth: { kind: 'token', token: input.token },
  });
  const user = parse(User, (await api.get('/user')).data);
  const { data } = await api.get('/projects', {
    query: {
      membership: 'true',
      min_access_level: String(GITLAB_SYNC_LEVEL),
      order_by: 'last_activity_at',
      per_page: '100',
    },
  });
  const projects = parse(z.array(Project), data).map((row) => {
    const level = Math.max(
      row.permissions?.project_access?.access_level ?? 0,
      row.permissions?.group_access?.access_level ?? 0,
    );
    return {
      path: row.path_with_namespace,
      name: row.name_with_namespace,
      url: row.web_url,
      accessLevel: level,
      role: roleName(level),
    };
  });
  return { username: user.username, name: user.name, projects };
}

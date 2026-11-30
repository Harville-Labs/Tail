import { z } from 'zod';
import { ProviderError } from './types.ts';
import { unreachable } from './unreachable.ts';

/** GitHub's page where a user lets the Tail GitHub App see who they are. */
export function githubAuthorizeUrl(input: {
  webUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const query = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    state: input.state,
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
    allow_signup: 'false',
  });
  return `${input.webUrl.replace(/\/+$/, '')}/login/oauth/authorize?${query}`;
}

const TokenAnswer = z.union([
  z.object({ access_token: z.string().min(1) }),
  z.object({ error: z.string(), error_description: z.string().optional() }),
]);
const GitHubUser = z.object({ id: z.number().int(), login: z.string() });
const GitLabStatus = z.object({ message: z.string().nullish() });

async function send(
  fetcher: typeof fetch,
  host: 'GitHub' | 'GitLab',
  url: string,
  init: RequestInit,
): Promise<{ status: number; data: unknown }> {
  let response: Response;
  try {
    response = await fetcher(url, init);
  } catch (error) {
    throw unreachable(
      host,
      error,
      (message) => new ProviderError('unavailable', message, { cause: error }),
    );
  }
  const text = await response.text();
  try {
    return { status: response.status, data: text ? JSON.parse(text) : null };
  } catch {
    return { status: response.status, data: null };
  }
}

/**
 * Trades the code GitHub returned for a user token, reads who the user is with `GET /user`, and
 * drops the token. The caller never sees it, so it can't be stored or logged.
 */
export async function githubUserFromCode(input: {
  fetch: typeof fetch;
  webUrl: string;
  apiUrl: string;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  verifier: string;
}): Promise<{ id: string; login: string }> {
  const exchange = await send(
    input.fetch,
    'GitHub',
    `${input.webUrl.replace(/\/+$/, '')}/login/oauth/access_token`,
    {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: input.clientId,
        client_secret: input.clientSecret,
        code: input.code,
        redirect_uri: input.redirectUri,
        code_verifier: input.verifier,
      }),
    },
  );
  const answer = TokenAnswer.safeParse(exchange.data);
  if (!answer.success || 'error' in answer.data) {
    const reason = answer.success && 'error' in answer.data ? answer.data.error : exchange.status;
    throw new ProviderError(
      'invalid',
      `GitHub did not accept the sign-in (${reason}). Press Link with GitHub again.`,
    );
  }
  const who = await send(input.fetch, 'GitHub', `${input.apiUrl.replace(/\/+$/, '')}/user`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${answer.data.access_token}`,
      'user-agent': 'Tail',
    },
  });
  const user = GitHubUser.safeParse(who.data);
  if (who.status !== 200 || !user.success) {
    throw new ProviderError(
      'invalid',
      `GitHub did not say who signed in (HTTP ${who.status}). Press Link with GitHub again.`,
    );
  }
  return { id: String(user.data.id), login: user.data.login };
}

/**
 * The status message a GitLab user shows, which GitLab serves without authentication. Null when
 * GitLab has no such user.
 */
export async function gitlabStatusMessage(input: {
  fetch: typeof fetch;
  baseUrl: string;
  username: string;
}): Promise<string | null> {
  const base = input.baseUrl.replace(/\/+$/, '');
  const { status, data } = await send(
    input.fetch,
    'GitLab',
    `${base}/api/v4/users/${encodeURIComponent(input.username)}/status`,
    { headers: { accept: 'application/json', 'user-agent': 'Tail' } },
  );
  if (status === 404) return null;
  const parsed = GitLabStatus.safeParse(data);
  if (status !== 200 || !parsed.success) {
    throw new ProviderError('unavailable', `GitLab did not show the status (HTTP ${status}).`);
  }
  return parsed.data.message ?? '';
}

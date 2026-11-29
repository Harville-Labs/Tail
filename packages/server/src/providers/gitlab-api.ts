import type { ProviderConnection } from './types.ts';
import { ProviderError } from './types.ts';
import { unreachable } from './unreachable.ts';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export type GitLabResponse = { data: unknown; nextPage: string | null };

function retryAt(headers: Headers): Date | undefined {
  const retryAfter = headers.get('retry-after');
  if (retryAfter && Number.isFinite(Number(retryAfter))) {
    return new Date(Date.now() + Number(retryAfter) * 1000);
  }
  const reset = headers.get('ratelimit-reset');
  return reset && Number.isFinite(Number(reset)) ? new Date(Number(reset) * 1000) : undefined;
}

function errorFor(
  status: number,
  headers: Headers,
  message: string,
  forbidden?: string,
): ProviderError {
  if (status === 429) {
    const at = retryAt(headers);
    return new ProviderError(
      'rate_limited',
      'GitLab rate limit reached.',
      at && { retryAfter: at },
    );
  }
  if (status === 403 && forbidden) return new ProviderError('forbidden', forbidden);
  if (status === 401 || status === 403) {
    return new ProviderError(
      'auth',
      `GitLab refused the token (HTTP ${status}). Check that it has not expired, has the api scope, and has at least the Planner role on the project.`,
    );
  }
  if (status === 404 || status === 410) {
    return new ProviderError('not_found', `GitLab returned HTTP ${status}.`);
  }
  if (status === 400 || status === 409 || status === 422) {
    return new ProviderError('invalid', `GitLab rejected the request: ${message}`);
  }
  return new ProviderError('unavailable', `GitLab returned HTTP ${status}.`);
}

function messageOf(body: unknown): string {
  if (body && typeof body === 'object') {
    const { message, error } = body as { message?: unknown; error?: unknown };
    const value = message ?? error;
    if (value !== undefined) return typeof value === 'string' ? value : JSON.stringify(value);
  }
  return 'no message';
}

function tokenOf(connection: ProviderConnection): string {
  if (connection.auth.kind !== 'token') {
    throw new ProviderError('auth', 'GitLab projects connect with an access token.');
  }
  return connection.auth.token;
}

/**
 * A minimal client for GitLab's v4 REST API that sends requests through an injected `fetch`.
 * Paths are relative to the project, or to `/api/v4` when `repo` is null.
 */
export function gitlabApi(
  fetcher: typeof fetch,
  connection: Omit<ProviderConnection, 'repo'> & { repo: string | null },
  signal?: AbortSignal,
) {
  const api = `${connection.baseUrl.replace(/\/+$/, '')}/api/v4`;
  const root =
    connection.repo === null ? api : `${api}/projects/${encodeURIComponent(connection.repo)}`;
  const token = tokenOf({ ...connection, repo: connection.repo ?? '' });

  async function request(
    method: Method,
    path: string,
    options: {
      query?: Record<string, string>;
      body?: Record<string, unknown>;
      forbidden?: string;
    } = {},
  ): Promise<GitLabResponse> {
    const query = options.query ? `?${new URLSearchParams(options.query)}` : '';
    let response: Response;
    try {
      response = await fetcher(`${root}${path}${query}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          'user-agent': 'Tail',
          ...(options.body && { 'content-type': 'application/json' }),
        },
        ...(options.body && { body: JSON.stringify(options.body) }),
        ...(signal && { signal }),
      });
    } catch (error) {
      throw unreachable(
        'GitLab',
        error,
        (message) => new ProviderError('unavailable', message, { cause: error }),
      );
    }
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!response.ok) {
      throw errorFor(response.status, response.headers, messageOf(data), options.forbidden);
    }
    return { data, nextPage: response.headers.get('x-next-page') || null };
  }

  return {
    get: (path: string, options: { query?: Record<string, string>; forbidden?: string } = {}) =>
      request('GET', path, options),
    post: (path: string, body: Record<string, unknown>, options: { forbidden?: string } = {}) =>
      request('POST', path, { body, ...options }),
    delete: (path: string, options: { forbidden?: string } = {}) =>
      request('DELETE', path, options),
    put: (path: string, body: Record<string, unknown>) => request('PUT', path, { body }),

    /** Every item of a paginated listing, one page at a time. */
    async *pages(
      path: string,
      query: Record<string, string>,
      forbidden?: string,
    ): AsyncGenerator<unknown[]> {
      let page: string | null = '1';
      while (page) {
        const { data, nextPage } = await request('GET', path, {
          query: { ...query, per_page: '100', page },
          ...(forbidden && { forbidden }),
        });
        if (!Array.isArray(data)) {
          throw new ProviderError('invalid', 'GitLab returned a listing that is not an array.');
        }
        yield data;
        page = nextPage;
      }
    },
  };
}

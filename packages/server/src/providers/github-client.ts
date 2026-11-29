import { Octokit } from '@octokit/rest';
import type { z } from 'zod';
import { DEFAULT_BASE_URLS, ProviderError } from './types.ts';
import { unreachable } from './unreachable.ts';

export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new ProviderError('invalid', `GitHub returned an unexpected response: ${result.error}`);
}

export function repoParts(repo: string): { owner: string; repo: string } {
  const [owner, name, ...rest] = repo.split('/');
  if (!owner || !name || rest.length > 0) {
    throw new ProviderError('invalid', `"${repo}" is not a GitHub repository. Use owner/name.`);
  }
  return { owner, repo: name };
}

function header(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const value = (headers as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : undefined;
}

/** HTTP status of an Octokit request error, or null for anything else. */
export function httpStatus(error: unknown): number | null {
  if (error instanceof ProviderError) return null;
  return error instanceof Error && 'status' in error && typeof error.status === 'number'
    ? error.status
    : null;
}

export function toProviderError(error: unknown, forbidden?: string): unknown {
  if (error instanceof ProviderError) return error;
  const status = httpStatus(error);
  if (status === null || !(error instanceof Error)) {
    return unreachable(
      'GitHub',
      error,
      (message) => new ProviderError('unavailable', message, { cause: error }),
    );
  }
  const headers = 'response' in error ? (error.response as { headers?: unknown })?.headers : null;
  const remaining = header(headers, 'x-ratelimit-remaining');
  const reset = header(headers, 'x-ratelimit-reset');
  const retryAfter = header(headers, 'retry-after');
  if (status === 429 || (status === 403 && (remaining === '0' || retryAfter))) {
    const at = retryAfter
      ? new Date(Date.now() + Number(retryAfter) * 1000)
      : reset
        ? new Date(Number(reset) * 1000)
        : undefined;
    return new ProviderError('rate_limited', 'GitHub rate limit reached.', {
      cause: error,
      ...(at && { retryAfter: at }),
    });
  }
  if (status === 403 && forbidden) {
    return new ProviderError('forbidden', forbidden, { cause: error });
  }
  if (status === 401 || status === 403) {
    return new ProviderError(
      'auth',
      `GitHub refused the Tail GitHub App (HTTP ${status}). Check on GitHub that the app is still installed with Issues read and write access to the repository, then resume sync.`,
      { cause: error },
    );
  }
  if (status === 404 || status === 410) {
    return new ProviderError('not_found', `GitHub returned HTTP ${status}.`, { cause: error });
  }
  if (status === 422) {
    return new ProviderError('invalid', `GitHub rejected the request: ${error.message}`, {
      cause: error,
    });
  }
  return new ProviderError('unavailable', `GitHub returned HTTP ${status}.`, { cause: error });
}

export async function call<T>(work: () => Promise<T>, forbidden?: string): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toProviderError(error, forbidden);
  }
}

/** GitHub Enterprise Server only serves the older REST version. */
const GITHUB_API_VERSION = '2026-03-10';
const GHES_API_VERSION = '2022-11-28';

const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

/** An Octokit that sends through the injected `fetch`, logs nothing, and pins the API version. */
export function octokit(options: {
  baseUrl: string;
  fetch: typeof fetch;
  token?: string;
  signal?: AbortSignal;
}): Octokit {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const client = new Octokit({
    ...(options.token && { auth: options.token }),
    baseUrl,
    userAgent: 'Tail',
    log: quiet,
    request: { fetch: options.fetch, ...(options.signal && { signal: options.signal }) },
  });
  const version = baseUrl === DEFAULT_BASE_URLS.github ? GITHUB_API_VERSION : GHES_API_VERSION;
  client.hook.before('request', (request) => {
    request.headers['x-github-api-version'] = version;
  });
  return client;
}

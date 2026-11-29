import { createHash } from 'node:crypto';

export type RateBudget = { limit: number; remaining: number; resetAt: Date; observedAt: Date };

export type RequestCounts = { sent: number; notModified: number; held: number };

type Cached = { etag: string; status: number; headers: [string, string][]; body: ArrayBuffer };

const MAX_CACHED = 500;
const MAX_CACHED_BYTES = 2 * 1024 * 1024;
const RATE_HEADERS = ['x-ratelimit-', 'ratelimit-'] as const;
const BODY_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding']);

/** Requests kept back for user edits and webhooks once a budget runs low: a tenth of it. */
export const reserveFor = (limit: number) => Math.max(10, Math.ceil(limit * 0.1));

/** Whether only the reserve is left of a budget that has not reset yet. */
export const inReserve = (budget: Pick<RateBudget, 'limit' | 'remaining' | 'resetAt'>, at: Date) =>
  budget.remaining <= reserveFor(budget.limit) && budget.resetAt > at;

function fingerprint(authorization: string | null): string {
  const token = (authorization ?? '').replace(/^\S+\s+/, '');
  return createHash('sha256').update(token).digest('hex').slice(0, 32);
}

const storable = (headers: Headers): [string, string][] =>
  [...headers].filter(([name]) => !BODY_HEADERS.has(name));

/**
 * The budget in a response's rate-limit headers. GitHub keeps separate buckets per resource;
 * only `core`, which issue sync spends, is tracked.
 */
function readBudget(headers: Headers, now: Date): RateBudget | null {
  const resource = headers.get('x-ratelimit-resource');
  if (resource && resource !== 'core') return null;
  for (const prefix of RATE_HEADERS) {
    const limit = Number(headers.get(`${prefix}limit`));
    const remaining = Number(headers.get(`${prefix}remaining`));
    const reset = Number(headers.get(`${prefix}reset`));
    if (headers.has(`${prefix}remaining`) && Number.isFinite(remaining) && reset > 0) {
      return {
        limit: Number.isFinite(limit) && limit > 0 ? limit : Math.max(remaining, 1),
        remaining,
        resetAt: new Date(reset * 1000),
        observedAt: now,
      };
    }
  }
  return null;
}

/**
 * Wraps `fetch` for provider calls. It keeps each token's rate-limit budget from the headers of
 * every response, and holds requests back with a synthetic 429 once only the reserve is left,
 * so the job retries after the reset instead of spending the reserve. GET responses carrying an
 * ETag are revalidated with If-None-Match, and a 304 is answered from the stored body, which
 * GitHub does not count against the rate limit.
 */
/**
 * A Response made here, or one from a fetch that leaves `url` empty, gets the URL it answered.
 * Octokit's paginate reads `response.url` for wrapped lists such as an installation's
 * repositories, and `new URL('')` throws.
 */
function withUrl(response: Response, url: string): Response {
  if (response.url) return response;
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

export function meteredFetch(options: { fetch: typeof fetch; now?: () => Date }) {
  const now = options.now ?? (() => new Date());
  const budgets = new Map<string, RateBudget>();
  const counts = new Map<string, RequestCounts>();
  const cache = new Map<string, Cached>();

  const countsFor = (key: string) => {
    let entry = counts.get(key);
    if (!entry) {
      entry = { sent: 0, notModified: 0, held: 0 };
      counts.set(key, entry);
    }
    return entry;
  };

  function remember(key: string, entry: Cached) {
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value ?? '');
  }

  async function metered(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const request =
      input instanceof Request ? new Request(input, init) : new Request(String(input), init);
    const token = fingerprint(request.headers.get('authorization'));
    const tally = countsFor(token);
    const budget = budgets.get(token);
    const at = now();
    if (budget && inReserve(budget, at)) {
      tally.held += 1;
      const seconds = Math.ceil((budget.resetAt.getTime() - at.getTime()) / 1000);
      return withUrl(
        new Response(
          JSON.stringify({ message: 'Tail is holding requests until the rate limit resets.' }),
          {
            status: 429,
            headers: { 'content-type': 'application/json', 'retry-after': String(seconds) },
          },
        ),
        request.url,
      );
    }
    const cacheKey = `${token} ${request.url}`;
    const cached = request.method === 'GET' ? cache.get(cacheKey) : undefined;
    if (cached) request.headers.set('if-none-match', cached.etag);
    tally.sent += 1;
    const response = await options.fetch(request);
    const observed = readBudget(response.headers, now());
    if (observed) budgets.set(token, observed);
    if (response.status === 304 && cached) {
      tally.notModified += 1;
      remember(cacheKey, cached);
      const headers = new Headers(cached.headers);
      for (const [name, value] of response.headers) {
        if (RATE_HEADERS.some((prefix) => name.startsWith(prefix))) headers.set(name, value);
      }
      return withUrl(
        new Response(cached.body.slice(0), { status: cached.status, headers }),
        request.url,
      );
    }
    const etag = response.headers.get('etag');
    if (request.method === 'GET' && response.status === 200 && etag) {
      const body = await response.arrayBuffer();
      if (body.byteLength <= MAX_CACHED_BYTES) {
        remember(cacheKey, { etag, status: 200, headers: storable(response.headers), body });
      }
      return withUrl(
        new Response(body.slice(0), { status: 200, headers: storable(response.headers) }),
        request.url,
      );
    }
    return withUrl(response, request.url);
  }

  return {
    fetch: Object.assign(metered, { preconnect: options.fetch.preconnect }) as typeof fetch,
    /** The latest budget seen for this token, or null before the first response. */
    budget: (token: string): RateBudget | null =>
      budgets.get(fingerprint(`token ${token}`)) ?? null,
    counts: (token: string): RequestCounts => ({ ...countsFor(fingerprint(`token ${token}`)) }),
  };
}

export type MeteredFetch = ReturnType<typeof meteredFetch>;

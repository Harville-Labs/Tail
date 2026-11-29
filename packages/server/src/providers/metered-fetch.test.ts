import { describe, expect, test } from 'bun:test';
import recorded from './fixtures/github-recovery.json';
import { createGitHubProvider } from './github.ts';
import { octokit } from './github-client.ts';
import { meteredFetch } from './metered-fetch.ts';
import { type Exchange, replayFetch, stubGitHubApp } from './replay.ts';
import { ProviderError } from './types.ts';

const exchanges = recorded as Exchange[];
const token = 'ghs_installation';
const connection = {
  baseUrl: 'https://api.github.com',
  repo: 'acme/app',
  auth: { kind: 'installation' as const, installationId: 7 },
};
const since = new Date('2026-11-29T10:24:56Z');
const listing = { connection, since, page: 1, openOnly: false };

function github(steps: readonly Exchange[], now?: () => Date) {
  const replay = replayFetch(steps);
  const metered = meteredFetch({ fetch: replay.fetch, ...(now && { now }) });
  return {
    ...replay,
    metered,
    github: createGitHubProvider({ fetch: metered.fetch, app: stubGitHubApp({ token }) }),
  };
}

const reply = (status: number, headers: Record<string, string>, body: unknown = []): Exchange => ({
  method: 'GET',
  path: '/repos/acme/app/issues/1',
  requestBody: null,
  status,
  headers: { 'content-type': 'application/json', ...headers },
  body,
});

describe('metered fetch against recorded GitHub responses', () => {
  test('an unchanged listing is revalidated with its ETag and answered from the stored page', async () => {
    const [first, notModified] = exchanges;
    if (!first || !notModified) throw new Error('The recording lacks the listing pair.');
    expect(notModified.status).toBe(304);
    const { github: provider, sent, metered } = github([first, notModified]);

    const fresh = await provider.listIssuePage(listing);
    const again = await provider.listIssuePage(listing);

    expect(sent[0]?.ifNoneMatch).toBeNull();
    expect(sent[1]?.ifNoneMatch).toBe(first.headers.etag ?? null);
    expect(again).toEqual(fresh);
    expect(fresh.issues.length).toBeGreaterThan(0);
    expect(metered.counts(token)).toEqual({ sent: 2, notModified: 1, held: 0 });
    expect(metered.budget(token)?.remaining).toBe(
      Number(notModified.headers['x-ratelimit-remaining']),
    );
  });

  test('the newest issues and the repository read through the same client', async () => {
    const { github: provider, remaining } = github(exchanges.slice(2, 4));
    expect(Array.isArray(await provider.listRecentIssues({ connection }))).toBe(true);
    await provider.checkRepository({ connection });
    expect(remaining()).toBe(0);
  });

  test('the webhook bucket does not overwrite the core budget', async () => {
    const { github: provider, metered } = github(exchanges.slice(3, 5));
    await provider.checkRepository({ connection });
    const core = metered.budget(token);
    await metered.fetch('https://api.github.com/repos/acme/app/hooks', {
      headers: { authorization: `token ${token}` },
    });
    expect(metered.budget(token)).toEqual(core);
    expect(core?.limit).toBe(5000);
  });

  test('a repository that does not exist stops sync with a fix', async () => {
    const missing = exchanges[5];
    if (!missing) throw new Error('The recording lacks the missing repository.');
    const { github: provider } = github([missing]);
    const gone = { ...connection, repo: 'acme/no-such-repository-tail' };
    const error = await provider.checkRepository({ connection: gone }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind: 'repository_not_found' });
  });
});

describe('rate-limit budget', () => {
  const now = new Date('2026-11-29T12:00:00Z');
  const resetAt = Math.floor(now.getTime() / 1000) + 600;

  test('once only the reserve is left, requests are held until the reset without being sent', async () => {
    const low = reply(
      200,
      {
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '500',
        'x-ratelimit-reset': String(resetAt),
      },
      {
        number: 1,
        html_url: 'https://github.com/acme/app/issues/1',
        title: 'A',
        body: '',
        state: 'open',
        labels: [],
        updated_at: now.toISOString(),
      },
    );
    const { github: provider, metered, sent } = github([low], () => now);

    await provider.getIssue({ connection, externalId: '1' });
    const error = await provider.getIssue({ connection, externalId: '1' }).catch((e: unknown) => e);

    expect(sent).toHaveLength(1);
    expect(error).toMatchObject({ kind: 'rate_limited', retryAfter: new Date(resetAt * 1000) });
    expect(metered.counts(token)).toMatchObject({ sent: 1, held: 1 });
  });

  test('a past reset lets requests through again', async () => {
    const issue = {
      number: 1,
      html_url: 'https://github.com/acme/app/issues/1',
      title: 'A',
      body: '',
      state: 'open',
      labels: [],
      updated_at: now.toISOString(),
    };
    const spent = reply(
      200,
      {
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(resetAt),
      },
      issue,
    );
    let clock = now;
    const { github: provider, sent } = github(
      [spent, { ...spent, headers: { 'content-type': 'application/json' } }],
      () => clock,
    );
    await provider.getIssue({ connection, externalId: '1' });
    clock = new Date((resetAt + 1) * 1000);
    await provider.getIssue({ connection, externalId: '1' });
    expect(sent).toHaveLength(2);
  });

  test('GitLab’s RateLimit headers are read the same way', async () => {
    const replay = replayFetch([
      reply(200, {
        'ratelimit-limit': '2000',
        'ratelimit-remaining': '1999',
        'ratelimit-reset': String(resetAt),
      }),
    ]);
    const metered = meteredFetch({ fetch: replay.fetch, now: () => now });
    await metered.fetch('https://gitlab.example/repos/acme/app/issues/1', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(metered.budget(token)).toMatchObject({ limit: 2000, remaining: 1999 });
  });
});

describe('responses keep their URL', () => {
  const repositories = {
    method: 'GET',
    path: '/installation/repositories?per_page=100',
    requestBody: null,
    status: 200,
    headers: { 'content-type': 'application/json', etag: '"repos-v1"' },
    body: {
      total_count: 2,
      repository_selection: 'selected',
      repositories: [
        { full_name: 'acme/api', private: true, html_url: 'https://github.com/acme/api' },
        { full_name: 'acme/web', private: false, html_url: 'https://github.com/acme/web' },
      ],
    },
  } satisfies Exchange;

  test('a stored page keeps the request URL, which paginating a wrapped list needs', async () => {
    const replay = replayFetch([repositories]);
    const metered = meteredFetch({ fetch: replay.fetch });
    const client = octokit({ baseUrl: 'https://api.github.com', fetch: metered.fetch, token });

    const rows = await client.paginate(client.rest.apps.listReposAccessibleToInstallation, {
      per_page: 100,
    });

    expect(rows.map((row) => row.full_name)).toEqual(['acme/api', 'acme/web']);
  });

  test('every response carries the URL it answered', async () => {
    const replay = replayFetch([repositories]);
    const metered = meteredFetch({ fetch: replay.fetch });
    const url = 'https://api.github.com/installation/repositories?per_page=100';

    const response = await metered.fetch(url, { headers: { authorization: `token ${token}` } });

    expect(response.url).toBe(url);
  });
});

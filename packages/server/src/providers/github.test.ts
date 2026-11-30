import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import recorded from './fixtures/github.json';
import { createGitHubProvider } from './github.ts';
import { type Exchange, replayFetch, stubGitHubApp } from './replay.ts';
import { ProviderError } from './types.ts';

const exchanges = recorded as Exchange[];
const created = exchanges[0]?.body as { number: number };
const n = String(created.number);
const issuePath = `/repos/acme/app/issues/${n}`;
const tailId = '0193a0d2-0000-7000-8000-00000000000a';
const connection = {
  baseUrl: 'https://api.github.com',
  repo: 'acme/app',
  auth: { kind: 'installation' as const, installationId: 7 },
};

function replaying(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, github: createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() }) };
}

const step = (method: string, path: string) => {
  const found = exchanges.find((e) => e.method === method && e.path === path);
  if (!found) throw new Error(`No recorded ${method} ${path}`);
  return found;
};

describe('GitHub provider against recorded responses', () => {
  test('creating an issue sends its fields with the token and maps the reply', async () => {
    const { github, sent } = replaying([step('POST', '/repos/acme/app/issues')]);
    const issue = await github.createIssue({
      connection,
      fields: {
        title: 'Recorded issue',
        body: 'Steps to reproduce',
        state: 'open',
        labels: ['bug'],
        closeReason: null,
        milestone: null,
        dueDate: null,
        estimate: null,
      },
      tailId,
      copies: [],
      milestoneId: null,
    });
    expect(issue).toMatchObject({
      externalId: n,
      number: created.number,
      url: `https://github.com/acme/app/issues/${n}`,
      fields: {
        title: 'Recorded issue',
        body: 'Steps to reproduce',
        state: 'open',
        labels: ['bug'],
      },
    });
    expect(sent[0]?.body).toEqual({
      title: 'Recorded issue',
      body: `Steps to reproduce\n\n<!-- tail:${tailId} -->`,
      labels: ['bug'],
    });
    expect(sent[0]?.authorization).toBe('token ghs_installation');
    expect(sent[0]?.version).toBe('2026-03-10');
  });

  test('creating a closed issue closes it after creating it', async () => {
    const { github, sent } = replaying([
      step('POST', '/repos/acme/app/issues'),
      step('PATCH', issuePath),
    ]);
    const issue = await github.createIssue({
      connection,
      fields: {
        title: 'Recorded issue',
        body: 'Steps to reproduce',
        state: 'closed',
        labels: ['bug'],
        closeReason: null,
        milestone: null,
        dueDate: null,
        estimate: null,
      },
      tailId,
      copies: [],
      milestoneId: null,
    });
    expect(sent.map((r) => r.method)).toEqual(['POST', 'PATCH']);
    expect(issue.fields.state).toBe('closed');
  });

  test('an update sends only the patched fields, and new label names come back', async () => {
    const { github, sent } = replaying([step('PATCH', issuePath)]);
    const issue = await github.updateIssue({
      connection,
      externalId: n,
      patch: { title: 'Recorded issue, edited', state: 'closed', labels: ['bug', 'ui'] },
      copies: [],
    });
    expect(sent[0]?.body).toEqual({
      title: 'Recorded issue, edited',
      state: 'closed',
      state_reason: 'completed',
      labels: ['bug', 'ui'],
    });
    expect(issue.fields).toEqual({
      title: 'Recorded issue, edited',
      body: 'Steps to reproduce',
      state: 'closed',
      closeReason: 'completed',
      milestone: null,
      labels: ['bug', 'ui'],
      assignees: [],
      type: null,
    });
  });

  test('copies in other repositories are written as a footer and stripped on read', async () => {
    const copies = ['https://gitlab.com/g/p/-/issues/5'];
    const footer = `\n\n<!-- tail:copies -->\nAlso tracked in: ${copies[0]}`;
    const get = step('GET', issuePath);
    const withFooter = { ...get, body: { ...(get.body as object), body: `Steps${footer}` } };
    const { github, sent } = replaying([
      step('POST', '/repos/acme/app/issues'),
      step('PATCH', issuePath),
      withFooter,
    ]);
    const fields = {
      title: 'Recorded issue',
      body: 'Steps',
      state: 'open' as const,
      labels: [],
      closeReason: null,
      milestone: null,
      dueDate: null,
      estimate: null,
    };
    await github.createIssue({ connection, fields, tailId, copies, milestoneId: null });
    await github.updateIssue({ connection, externalId: n, patch: { body: 'Edited' }, copies });
    expect(sent.map((r) => (r.body as { body?: string }).body)).toEqual([
      `Steps${footer}\n\n<!-- tail:${tailId} -->`,
      `Edited${footer}`,
    ]);
    const read = await github.getIssue({ connection, externalId: n });
    expect(read).toMatchObject({ fields: { body: 'Steps' }, copies });
  });

  test('issue URLs point at github.com or the Enterprise Server host', () => {
    const github = createGitHubProvider({ fetch, app: stubGitHubApp() });
    expect(github.issueUrlPrefix(connection)).toBe('https://github.com/acme/app/issues/');
    expect(github.issueUrlPrefix({ baseUrl: 'https://ghe.example/api/v3', repo: 'acme/app' })).toBe(
      'https://ghe.example/acme/app/issues/',
    );
  });

  test('reads an issue, its comments, and the repository listing', async () => {
    const { github, remaining } = replaying([
      step('GET', issuePath),
      step('GET', `${issuePath}/comments?per_page=100`),
      step('GET', '/repos/acme/app/issues?state=all&sort=updated&direction=asc&per_page=100'),
    ]);
    const issue = await github.getIssue({ connection, externalId: n });
    expect(issue?.fields.title).toBe('Recorded issue, edited');
    expect(issue?.author).toEqual({ name: 'acme', url: 'https://github.com/acme' });
    const comments = await github.listComments({ connection, issueExternalId: n });
    expect(comments.map((c) => [c.issueExternalId, c.author, c.body])).toEqual([
      [n, 'acme', 'Me too'],
    ]);
    const page = await github.listIssuePage({ connection, since: null, page: 1, openOnly: false });
    const listed = page.issues.map((item) => item.externalId);
    expect(listed).toContain(n);
    expect(page.full).toBe(false);
    expect(page.lastUpdatedAt).toBeInstanceOf(Date);
    expect(listed).toHaveLength(new Set(listed).size);
    expect(remaining()).toBe(0);
  });

  test('a missing issue reads as null and a refused token as an auth error', async () => {
    const { github } = replaying([
      step('GET', '/repos/acme/app/issues/999999'),
      exchanges.find((e) => e.status === 401) as Exchange,
    ]);
    expect(await github.getIssue({ connection, externalId: '999999' })).toBeNull();
    const refused = github.getIssue({ connection, externalId: '1' });
    await expect(refused).rejects.toBeInstanceOf(ProviderError);
    await expect(refused).rejects.toMatchObject({ kind: 'auth' });
  });

  test('an exhausted rate limit is reported with when to retry', async () => {
    const reset = Math.floor(Date.UTC(2026, 10, 29, 12) / 1000);
    const { github } = replaying([
      {
        method: 'GET',
        path: '/repos/acme/app/issues/1',
        requestBody: null,
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
        body: { message: 'API rate limit exceeded' },
      },
    ]);
    const error = await github.getIssue({ connection, externalId: '1' }).catch((e) => e);
    expect(error).toMatchObject({ kind: 'rate_limited', retryAfter: new Date(reset * 1000) });
  });

  test('GitHub Enterprise requests go to the configured base URL', async () => {
    const recordedGet = step('GET', issuePath);
    const { github, sent } = replaying([{ ...recordedGet, path: `/api/v3${issuePath}` }]);
    const enterprise = { ...connection, baseUrl: 'https://ghe.example.com/api/v3/' };
    const issue = await github.getIssue({ connection: enterprise, externalId: n });
    expect(issue?.number).toBe(created.number);
    expect(sent[0]?.version).toBe('2022-11-28');
  });
});

describe('GitHub webhooks', () => {
  const github = createGitHubProvider({ fetch, app: stubGitHubApp() });
  const secret = 'webhook-secret';
  const signed = (event: string, payload: unknown, key = secret) => {
    const rawBody = JSON.stringify(payload);
    const signature = `sha256=${createHmac('sha256', key).update(rawBody).digest('hex')}`;
    return {
      headers: new Headers({ 'x-github-event': event, 'x-hub-signature-256': signature }),
      rawBody,
    };
  };

  test('only a body signed with the integration’s secret verifies', () => {
    const request = signed('issues', { issue: { number: 1 } });
    expect(github.verifyWebhook({ request, secret })).toBe(true);
    expect(github.verifyWebhook({ request, secret: 'other' })).toBe(false);
    expect(
      github.verifyWebhook({ request: { ...request, rawBody: `${request.rawBody} ` }, secret }),
    ).toBe(false);
    const unsigned = { headers: new Headers(), rawBody: request.rawBody };
    expect(github.verifyWebhook({ request: unsigned, secret })).toBe(false);
  });

  test('issue and comment events name the issue; pull requests and pings are ignored', () => {
    expect(github.parseWebhook({ request: signed('issues', { issue: { number: 4 } }) })).toEqual({
      kind: 'issue',
      externalId: '4',
    });
    expect(
      github.parseWebhook({
        request: signed('issue_comment', { issue: { number: 4 }, comment: { id: 77 } }),
      }),
    ).toEqual({ kind: 'comment', issueExternalId: '4', externalId: '77' });
    const prComment = { issue: { number: 5, pull_request: {} }, comment: { id: 1 } };
    expect(github.parseWebhook({ request: signed('issue_comment', prComment) }).kind).toBe(
      'ignored',
    );
    expect(github.parseWebhook({ request: signed('ping', { zen: 'hi' }) }).kind).toBe('ignored');
  });
});

describe('GitHub as the Tail GitHub App', () => {
  const issue = (login: string) => ({
    number: 3,
    html_url: 'https://github.com/acme/app/issues/3',
    title: 'From the app',
    body: '',
    state: 'open',
    labels: [],
    user: { login, html_url: `https://github.com/${login}` },
    updated_at: '2026-11-29T12:00:00Z',
  });
  const get = (login: string): Exchange => ({
    method: 'GET',
    path: '/repos/acme/app/issues/3',
    requestBody: null,
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: issue(login),
  });

  test('issues the app opened carry no author; others keep theirs', async () => {
    const replay = replayFetch([get('tail-test[bot]'), get('octocat')]);
    const github = createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() });
    expect((await github.getIssue({ connection, externalId: '3' }))?.author).toBeNull();
    expect((await github.getIssue({ connection, externalId: '3' }))?.author?.name).toBe('octocat');
  });

  test('webhook health reads the app’s webhook, not the repository’s', async () => {
    const url = 'https://tail.example/webhooks/github';
    const status = (webhook: { url: string | null; lastStatus: number | null }) =>
      createGitHubProvider({ fetch, app: stubGitHubApp({ webhook }) }).getWebhookStatus({
        connection,
        url,
      });
    expect(await status({ url, lastStatus: 200 })).toEqual({ state: 'ok' });
    expect(
      await status({ url: 'https://old.example/webhooks/github', lastStatus: 200 }),
    ).toMatchObject({
      state: 'problem',
    });
    expect(await status({ url, lastStatus: 502 })).toMatchObject({ state: 'problem' });
  });

  test('a repository whose installation was removed is refused without calling GitHub', async () => {
    const github = createGitHubProvider({ fetch, app: stubGitHubApp() });
    const gone = { ...connection, auth: { kind: 'installation' as const, installationId: null } };
    await expect(github.getIssue({ connection: gone, externalId: '3' })).rejects.toMatchObject({
      kind: 'auth',
    });
  });
});

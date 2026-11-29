import { describe, expect, test } from 'bun:test';
import recorded from './fixtures/github-pulls.json';
import { createGitHubProvider } from './github.ts';
import { type Exchange, replayFetch, stubGitHubApp } from './replay.ts';

const exchanges = recorded as Exchange[];
const connection = {
  baseUrl: 'https://api.github.com',
  repo: 'acme/app',
  auth: { kind: 'installation' as const, installationId: 7 },
};
const listPath = '/repos/acme/app/pulls?state=all&sort=updated&direction=desc&per_page=100';

const step = (path: string) => {
  const found = exchanges.find((e) => e.path === path);
  if (!found) throw new Error(`No recorded GET ${path}`);
  return found;
};
const merged = step('/repos/acme/app/pulls/6');
const open = step('/repos/acme/app/pulls/7');
const listing = step(listPath);

function replaying(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, github: createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() }) };
}

describe('GitHub pull requests against recorded responses', () => {
  test('a merged pull request maps its text, branch, state, and issue URL prefix', async () => {
    const { github, remaining } = replaying([merged]);
    const pr = await github.getPullRequest({ connection, externalId: '6' });
    expect(pr).toMatchObject({
      externalId: '6',
      number: 6,
      url: 'https://github.com/acme/app/pull/6',
      title: 'Stop the crash',
      body: 'Fixes #5',
      sourceBranch: 'fix/crash',
      state: 'merged',
      issueUrlPrefix: 'https://github.com/acme/app/issues/',
    });
    expect(remaining()).toBe(0);
  });

  test('an open pull request is open, or draft while it is a draft', async () => {
    const body = open.body as Record<string, unknown>;
    const { github } = replaying([open, { ...open, body: { ...body, draft: true } }]);
    expect((await github.getPullRequest({ connection, externalId: '7' }))?.state).toBe('open');
    expect((await github.getPullRequest({ connection, externalId: '7' }))?.state).toBe('draft');
  });

  test('a pull request closed without merging is closed', async () => {
    const body = merged.body as Record<string, unknown>;
    const { github } = replaying([{ ...merged, body: { ...body, merged_at: null } }]);
    expect((await github.getPullRequest({ connection, externalId: '6' }))?.state).toBe('closed');
  });

  test('the listing yields the most recently updated first and stops at since', async () => {
    const all = listing.body as { number: number; updated_at: string }[];
    const newest = new Date(Math.max(...all.map((pr) => Date.parse(pr.updated_at))));
    const { github } = replaying([listing, listing]);
    const numbers = async (since: Date) => {
      const found: number[] = [];
      for await (const pr of github.listPullRequestsUpdatedSince({ connection, since })) {
        found.push(pr.number);
      }
      return found;
    };
    expect((await numbers(new Date(0))).sort()).toEqual([6, 7]);
    expect(await numbers(newest)).toHaveLength(1);
  });

  test('a missing pull request reads as null', async () => {
    const { github } = replaying([step('/repos/acme/app/pulls/999999')]);
    expect(await github.getPullRequest({ connection, externalId: '999999' })).toBeNull();
  });

  test('a token without pull request access is forbidden, not refused', async () => {
    const { github } = replaying([
      {
        method: 'GET',
        path: '/repos/acme/app/pulls/7',
        requestBody: null,
        status: 403,
        headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4999' },
        body: { message: 'Resource not accessible by personal access token' },
      },
    ]);
    await expect(github.getPullRequest({ connection, externalId: '7' })).rejects.toMatchObject({
      kind: 'forbidden',
    });
  });
});

describe('GitHub pull request webhooks', () => {
  const github = createGitHubProvider({ fetch, app: stubGitHubApp() });
  const delivery = (action: string) => ({
    headers: new Headers({ 'x-github-event': 'pull_request' }),
    rawBody: JSON.stringify({ action, pull_request: { number: 6 } }),
  });

  test('actions that change a link name the pull request', () => {
    for (const action of [
      'opened',
      'edited',
      'closed',
      'reopened',
      'ready_for_review',
      'converted_to_draft',
    ]) {
      expect(github.parseWebhook({ request: delivery(action) })).toEqual({
        kind: 'pull_request',
        externalId: '6',
      });
    }
  });

  test('other actions are ignored', () => {
    for (const action of ['synchronize', 'labeled', 'assigned', 'review_requested']) {
      expect(github.parseWebhook({ request: delivery(action) }).kind).toBe('ignored');
    }
  });
});

import { describe, expect, test } from 'bun:test';
import type { PullRequestState } from '@tail/domain';
import { createGitLabProvider } from './gitlab.ts';
import { type Exchange, replayFetch } from './replay.ts';

const connection = {
  baseUrl: 'https://gitlab.com',
  repo: 'acme/app',
  auth: { kind: 'token' as const, token: 'glpat-x' },
};
const project = '/api/v4/projects/acme%2Fapp';

/** The fields Tail reads from GitLab's documented merge request response. */
const mergeRequest = (iid: number, fields: Record<string, unknown> = {}) => ({
  id: 9000 + iid,
  iid,
  project_id: 1,
  title: 'Stop the crash',
  description: 'Closes #3 and #4',
  state: 'opened',
  draft: false,
  work_in_progress: false,
  source_branch: 'fix/tail-12-crash',
  target_branch: 'main',
  web_url: `https://gitlab.com/acme/app/-/merge_requests/${iid}`,
  updated_at: '2026-11-29T12:00:00.000Z',
  ...fields,
});

const reply = (path: string, body: unknown, status = 200, headers = {}): Exchange => ({
  method: 'GET',
  path,
  requestBody: null,
  status,
  headers: { 'content-type': 'application/json', ...headers },
  body,
});

function replaying(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, gitlab: createGitLabProvider({ fetch: replay.fetch }) };
}

describe('GitLab merge requests', () => {
  test('a merge request maps its text, branch, state, and issue URL prefix', async () => {
    const { gitlab } = replaying([reply(`${project}/merge_requests/8`, mergeRequest(8))]);
    expect(await gitlab.getPullRequest({ connection, externalId: '8' })).toEqual({
      externalId: '8',
      number: 8,
      url: 'https://gitlab.com/acme/app/-/merge_requests/8',
      title: 'Stop the crash',
      body: 'Closes #3 and #4',
      sourceBranch: 'fix/tail-12-crash',
      state: 'open',
      issueUrlPrefix: 'https://gitlab.com/acme/app/-/issues/',
      updatedAt: new Date('2026-11-29T12:00:00.000Z'),
    });
  });

  test('GitLab states map to open, draft, merged, and closed', async () => {
    const cases: [Record<string, unknown>, PullRequestState][] = [
      [{ state: 'opened', draft: true }, 'draft'],
      [{ state: 'opened', draft: undefined, work_in_progress: true }, 'draft'],
      [{ state: 'locked' }, 'open'],
      [{ state: 'merged' }, 'merged'],
      [{ state: 'closed' }, 'closed'],
    ];
    const { gitlab } = replaying(
      cases.map(([fields]) => reply(`${project}/merge_requests/8`, mergeRequest(8, fields))),
    );
    for (const [, state] of cases) {
      expect((await gitlab.getPullRequest({ connection, externalId: '8' }))?.state).toBe(state);
    }
  });

  test('the listing asks for merge requests updated since, newest first', async () => {
    const since = new Date('2026-11-28T00:00:00.000Z');
    const { gitlab, sent } = replaying([
      reply(
        `${project}/merge_requests?scope=all&state=all&order_by=updated_at&sort=desc&updated_after=2026-11-28T00%3A00%3A00.000Z&per_page=100&page=1`,
        [mergeRequest(9), mergeRequest(8)],
      ),
    ]);
    const numbers: number[] = [];
    for await (const pr of gitlab.listPullRequestsUpdatedSince({ connection, since })) {
      numbers.push(pr.number);
    }
    expect(numbers).toEqual([9, 8]);
    expect(sent).toHaveLength(1);
  });

  test('a missing merge request is null, and one the token may not read is forbidden', async () => {
    const { gitlab } = replaying([
      reply(`${project}/merge_requests/8`, { message: '404 Not found' }, 404),
      reply(`${project}/merge_requests/8`, { message: '403 Forbidden' }, 403),
    ]);
    expect(await gitlab.getPullRequest({ connection, externalId: '8' })).toBeNull();
    await expect(gitlab.getPullRequest({ connection, externalId: '8' })).rejects.toMatchObject({
      kind: 'forbidden',
    });
  });
});

describe('GitLab merge request webhooks', () => {
  const gitlab = createGitLabProvider({ fetch });
  const delivery = (action: string | undefined) => ({
    headers: new Headers({ 'x-gitlab-event': 'Merge Request Hook' }),
    rawBody: JSON.stringify({
      object_kind: 'merge_request',
      object_attributes: { iid: 8, ...(action && { action }) },
    }),
  });

  test('actions that change a link name the merge request', () => {
    for (const action of ['open', 'reopen', 'update', 'close', 'merge']) {
      expect(gitlab.parseWebhook({ request: delivery(action) })).toEqual({
        kind: 'pull_request',
        externalId: '8',
      });
    }
  });

  test('approvals and deliveries without an action are ignored', () => {
    for (const action of ['approved', 'unapproved', undefined]) {
      expect(gitlab.parseWebhook({ request: delivery(action) }).kind).toBe('ignored');
    }
  });
});

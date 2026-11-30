import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { createGitHubProvider } from './github.ts';
import { parseGitHubWebhook } from './github-webhook.ts';
import { type Exchange, replayFetch, stubGitHubApp } from './replay.ts';
import { ProviderError } from './types.ts';

const connection = {
  baseUrl: 'https://api.github.com',
  repo: 'acme/app',
  auth: { kind: 'installation' as const, installationId: 7 },
};

const reply = (method: string, path: string, status: number, body: unknown = null): Exchange => ({
  method,
  path,
  requestBody: null,
  status,
  headers: body === null ? {} : { 'content-type': 'application/json' },
  body,
});

function replaying(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, github: createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() }) };
}

const issue = (number: number, url: string, extra: object = {}) => ({
  number,
  html_url: url,
  title: 'Crash on start',
  body: '',
  state: 'open',
  labels: [],
  updated_at: '2026-11-29T12:00:00Z',
  ...extra,
});

const nodeLookup = (issueNode: { id: string } | null) =>
  reply('POST', '/graphql', 200, { data: { repository: { issue: issueNode } } });

describe('GitHub issue deletion and transfer', () => {
  test('a 410 reads as deleted, and a 404 as hidden because it may be a transfer out of reach', async () => {
    const { github } = replaying([
      reply('GET', '/repos/acme/app/issues/12', 410, { message: 'This issue was deleted' }),
      reply('GET', '/repos/acme/app/issues/13', 404, { message: 'Not Found' }),
    ]);
    expect(await github.issueGone({ connection, externalId: '12' })).toEqual({ kind: 'deleted' });
    expect(await github.issueGone({ connection, externalId: '13' })).toEqual({ kind: 'hidden' });
  });

  test('a server error while reading why an issue is gone throws instead of deleting', async () => {
    const { github } = replaying([
      reply('GET', '/repos/acme/app/issues/12', 502, { message: 'Bad Gateway' }),
    ]);
    await expect(github.issueGone({ connection, externalId: '12' })).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  test('an issue answered from another repository reads as transferred there', async () => {
    const { github } = replaying([
      reply(
        'GET',
        '/repos/acme/app/issues/12',
        200,
        issue(4, 'https://github.com/acme/other/issues/4'),
      ),
    ]);
    expect(await github.issueGone({ connection, externalId: '12' })).toEqual({
      kind: 'transferred',
      repo: 'acme/other',
      externalId: '4',
    });
  });

  test('a pull request reads as hidden, and an issue still here as not gone', async () => {
    const { github } = replaying([
      reply(
        'GET',
        '/repos/acme/app/issues/12',
        200,
        issue(12, 'https://github.com/acme/app/pull/12', { pull_request: {} }),
      ),
      reply(
        'GET',
        '/repos/acme/app/issues/13',
        200,
        issue(13, 'https://github.com/ACME/app/issues/13'),
      ),
    ]);
    expect(await github.issueGone({ connection, externalId: '12' })).toEqual({ kind: 'hidden' });
    expect(await github.issueGone({ connection, externalId: '13' })).toBeNull();
  });

  test('a refused token or a server error is thrown, never read as a deletion', async () => {
    const { github } = replaying([
      reply('GET', '/repos/acme/app/issues/12', 401, { message: 'Bad credentials' }),
      reply('GET', '/repos/acme/app/issues/12', 502, { message: 'Bad gateway' }),
    ]);
    await expect(github.issueGone({ connection, externalId: '12' })).rejects.toMatchObject({
      kind: 'auth',
    });
    await expect(github.issueGone({ connection, externalId: '12' })).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  test('a repository with issues turned off stops sync instead of reading issues as deleted', async () => {
    const { github } = replaying([
      reply('GET', '/repos/acme/app', 200, { full_name: 'acme/app', has_issues: false }),
    ]);
    await expect(github.checkRepository({ connection })).rejects.toMatchObject({
      kind: 'repository_not_found',
    });
  });

  test('deletes an issue with the deleteIssue mutation on its node id', async () => {
    const { github, sent } = replaying([
      nodeLookup({ id: 'I_kwDOA' }),
      reply('POST', '/graphql', 200, { data: { deleteIssue: { clientMutationId: null } } }),
    ]);
    expect(await github.deleteIssue({ connection, externalId: '12' })).toBe('deleted');
    expect(sent[0]?.body).toMatchObject({ variables: { owner: 'acme', repo: 'app', number: 12 } });
    expect(sent[1]?.body).toMatchObject({ variables: { id: 'I_kwDOA' } });
    expect(sent[1]?.body).toMatchObject({ query: expect.stringContaining('deleteIssue') });
  });

  test('an issue already gone is deleted without a mutation', async () => {
    const { github, remaining } = replaying([
      reply('POST', '/graphql', 200, {
        data: { repository: { issue: null } },
        errors: [
          { type: 'NOT_FOUND', message: 'Could not resolve to an Issue with the number of 12.' },
        ],
      }),
    ]);
    expect(await github.deleteIssue({ connection, externalId: '12' })).toBe('deleted');
    expect(remaining()).toBe(0);
  });

  test('a refusal to delete reads as refused, not as a refused token', async () => {
    const forbidden = reply('POST', '/graphql', 200, {
      data: { deleteIssue: null },
      errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible by integration' }],
    });
    const plain403 = reply('POST', '/graphql', 403, {
      message: 'Resource not accessible by integration',
    });
    const { github } = replaying([
      nodeLookup({ id: 'I_1' }),
      forbidden,
      nodeLookup({ id: 'I_1' }),
      plain403,
    ]);
    expect(await github.deleteIssue({ connection, externalId: '12' })).toBe('refused');
    expect(await github.deleteIssue({ connection, externalId: '12' })).toBe('refused');
  });

  test('a failed lookup is thrown, so the delete is tried again', async () => {
    const { github } = replaying([reply('POST', '/graphql', 502, { message: 'Bad gateway' })]);
    await expect(github.deleteIssue({ connection, externalId: '12' })).rejects.toBeInstanceOf(
      ProviderError,
    );
  });

  test('deletes a comment, a comment already gone counts as deleted, and a 403 is a refusal', async () => {
    const { github, remaining } = replaying([
      reply('DELETE', '/repos/acme/app/issues/comments/77', 204),
      reply('DELETE', '/repos/acme/app/issues/comments/78', 404, { message: 'Not Found' }),
      reply('DELETE', '/repos/acme/app/issues/comments/79', 403, {
        message: 'Resource not accessible by integration',
      }),
    ]);
    const remove = (externalId: string) =>
      github.deleteComment({ connection, issueExternalId: '12', externalId });
    expect(await remove('77')).toBe('deleted');
    expect(await remove('78')).toBe('deleted');
    expect(await remove('79')).toBe('refused');
    expect(remaining()).toBe(0);
  });
});

describe('GitHub issue and comment webhooks for deletes, transfers, and edits', () => {
  const signed = (event: string, payload: unknown) => {
    const rawBody = JSON.stringify(payload);
    const signature = `sha256=${createHmac('sha256', 's').update(rawBody).digest('hex')}`;
    return {
      headers: new Headers({ 'x-github-event': event, 'x-hub-signature-256': signature }),
      rawBody,
    };
  };
  const repository = { id: 1, full_name: 'acme/app', name: 'app', owner: { login: 'acme' } };
  const sender = { login: 'octocat', id: 1 };
  const theIssue = issue(12, 'https://github.com/acme/app/issues/12');

  test('a deleted issue queues a pull of that issue', () => {
    const payload = { action: 'deleted', issue: theIssue, repository, sender };
    expect(parseGitHubWebhook(signed('issues', payload))).toEqual({
      kind: 'issue',
      externalId: '12',
    });
  });

  test('a transferred issue queues a pull of its old number, which the re-read settles', () => {
    const payload = {
      action: 'transferred',
      changes: {
        new_issue: issue(4, 'https://github.com/acme/other/issues/4'),
        new_repository: { id: 2, full_name: 'acme/other', name: 'other', owner: { login: 'acme' } },
      },
      issue: theIssue,
      repository,
      sender,
    };
    expect(parseGitHubWebhook(signed('issues', payload))).toEqual({
      kind: 'issue',
      externalId: '12',
    });
  });

  test('an edited or deleted comment queues a pull of its issue', () => {
    for (const action of ['edited', 'deleted']) {
      const payload = {
        action,
        ...(action === 'edited' && { changes: { body: { from: 'Old text' } } }),
        comment: { id: 77, body: 'New text', user: { login: 'octocat' } },
        issue: theIssue,
        repository,
        sender,
      };
      expect(parseGitHubWebhook(signed('issue_comment', payload))).toEqual({
        kind: 'comment',
        issueExternalId: '12',
        externalId: '77',
      });
    }
  });
});

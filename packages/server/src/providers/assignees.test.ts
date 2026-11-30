import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { createGitHubProvider } from './github.ts';
import { parseGitHubWebhook } from './github-webhook.ts';
import { createGitLabProvider } from './gitlab.ts';
import { type Exchange, replayFetch, stubGitHubApp } from './replay.ts';

const reply = (method: string, path: string, status: number, body: unknown = null): Exchange => ({
  method,
  path,
  requestBody: null,
  status,
  headers: body === null ? {} : { 'content-type': 'application/json' },
  body,
});

const github = {
  baseUrl: 'https://api.github.com',
  repo: 'acme/app',
  auth: { kind: 'installation' as const, installationId: 7 },
};
const gitlab = {
  baseUrl: 'https://gitlab.com',
  repo: 'acme/app',
  auth: { kind: 'token' as const, token: 'glpat-x' },
};
const project = '/api/v4/projects/acme%2Fapp';

/** Shaped like the issue in GitHub's "Get an issue" example. */
const githubIssue = (extra: object = {}) => ({
  number: 12,
  html_url: 'https://github.com/acme/app/issues/12',
  title: 'Crash',
  body: '',
  state: 'open',
  labels: [],
  assignees: [],
  type: null,
  updated_at: '2026-11-29T12:00:00Z',
  ...extra,
});

/** Shaped like the issue in GitLab's "Single project issue" example. */
const gitlabIssue = (extra: object = {}) => ({
  iid: 17,
  web_url: 'https://gitlab.com/acme/app/-/issues/17',
  title: 'Crash',
  description: '',
  state: 'opened',
  labels: [],
  assignees: [],
  updated_at: '2026-11-29T12:00:00Z',
  ...extra,
});

const issueTypes = [
  { id: 1, node_id: 'IT_1', name: 'Bug', description: null, color: 'red', is_enabled: true },
  { id: 2, node_id: 'IT_2', name: 'Feature', description: null, color: 'blue', is_enabled: true },
  { id: 3, node_id: 'IT_3', name: 'Task', description: null, color: 'gray', is_enabled: false },
];

function githubReplay(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return {
    ...replay,
    provider: createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() }),
  };
}

describe('GitHub assignees and issue types', () => {
  test('reads assignees in lowercase and a type Tail has, and no type Tail lacks', async () => {
    const { provider } = githubReplay([
      reply(
        'GET',
        '/repos/acme/app/issues/12',
        200,
        githubIssue({
          assignees: [{ login: 'Octocat' }, { login: 'hubot' }],
          type: { name: 'Bug' },
        }),
      ),
      reply('GET', '/repos/acme/app/issues/12', 200, githubIssue({ type: { name: 'Epic' } })),
      reply('GET', '/repos/acme/app/issues/12', 200, { ...githubIssue(), type: undefined }),
    ]);
    expect(
      (await provider.getIssue({ connection: github, externalId: '12' }))?.fields,
    ).toMatchObject({ assignees: ['hubot', 'octocat'], type: 'bug' });
    expect(
      (await provider.getIssue({ connection: github, externalId: '12' }))?.fields.type,
    ).toBeNull();
    const older = await provider.getIssue({ connection: github, externalId: '12' });
    expect(older?.fields).not.toHaveProperty('type');
  });

  test('writes assignees as a list, and a type by the repository’s own name', async () => {
    const { provider, sent } = githubReplay([
      reply('GET', '/repos/acme/app/issue-types', 200, issueTypes),
      reply('PATCH', '/repos/acme/app/issues/12', 200, githubIssue()),
    ]);
    await provider.updateIssue({
      connection: github,
      externalId: '12',
      patch: { assignees: ['hubot', 'octocat'], type: 'feature' },
      copies: [],
    });
    expect(sent[1]?.body).toEqual({ assignees: ['hubot', 'octocat'], type: 'Feature' });
  });

  test('a type the repository lacks or has turned off clears the type', async () => {
    const { provider, sent } = githubReplay([
      reply('GET', '/repos/acme/app/issue-types', 200, issueTypes),
      reply('PATCH', '/repos/acme/app/issues/12', 200, githubIssue()),
    ]);
    await provider.updateIssue({
      connection: github,
      externalId: '12',
      patch: { type: 'task' },
      copies: [],
    });
    expect(sent[1]?.body).toEqual({ type: null });
  });

  test('a repository without issue types gets no type', async () => {
    const { provider, sent } = githubReplay([
      reply('GET', '/repos/acme/app/issue-types', 404, { message: 'Not Found' }),
      reply('PATCH', '/repos/acme/app/issues/12', 200, githubIssue()),
    ]);
    await provider.updateIssue({
      connection: github,
      externalId: '12',
      patch: { type: 'bug', title: 'Crash' },
      copies: [],
    });
    expect(sent[1]?.body).toEqual({ title: 'Crash' });
  });

  test('GitHub keeps at most ten assignees', async () => {
    const { provider, sent } = githubReplay([
      reply('PATCH', '/repos/acme/app/issues/12', 200, githubIssue()),
    ]);
    const many = Array.from({ length: 12 }, (_, i) => `user${String(i).padStart(2, '0')}`);
    await provider.updateIssue({
      connection: github,
      externalId: '12',
      patch: { assignees: many },
      copies: [],
    });
    expect(sent[0]?.body).toMatchObject({ assignees: many.slice(0, 10) });
  });

  test('canAssign is a 204, and a 404 is no', async () => {
    const { provider, remaining } = githubReplay([
      reply('GET', '/repos/acme/app/assignees/octocat', 204),
      reply('GET', '/repos/acme/app/assignees/stranger', 404, { message: 'Not Found' }),
    ]);
    expect(await provider.canAssign({ connection: github, login: 'octocat' })).toBe(true);
    expect(await provider.canAssign({ connection: github, login: 'stranger' })).toBe(false);
    expect(remaining()).toBe(0);
  });
});

describe('GitLab assignees', () => {
  function gitlabReplay(steps: readonly Exchange[]) {
    const replay = replayFetch(steps);
    return { ...replay, provider: createGitLabProvider({ fetch: replay.fetch }) };
  }

  test('reads assignee usernames, and carries no issue type', async () => {
    const { provider } = gitlabReplay([
      reply(
        'GET',
        `${project}/issues/17`,
        200,
        gitlabIssue({ assignees: [{ id: 1, username: 'Jack_Smith' }], issue_type: 'incident' }),
      ),
    ]);
    const issue = await provider.getIssue({
      connection: { ...gitlab, unsupported: ['blockedBy'] },
      externalId: '17',
    });
    expect(issue?.fields.assignees).toEqual(['jack_smith']);
    expect(issue?.fields).not.toHaveProperty('type');
  });

  test('writes assignees as user ids, looked up by username, and none as [0]', async () => {
    const { provider, sent } = gitlabReplay([
      reply('GET', '/api/v4/users?username=jack_smith', 200, [{ id: 5, username: 'jack_smith' }]),
      reply('GET', '/api/v4/users?username=gone', 200, []),
      reply('PUT', `${project}/issues/17`, 200, gitlabIssue()),
      reply('PUT', `${project}/issues/17`, 200, gitlabIssue()),
    ]);
    await provider.updateIssue({
      connection: gitlab,
      externalId: '17',
      patch: { assignees: ['jack_smith', 'gone'], type: 'bug' },
      copies: [],
    });
    expect(sent[2]?.body).toEqual({ assignee_ids: [5] });
    await provider.updateIssue({
      connection: gitlab,
      externalId: '17',
      patch: { assignees: [] },
      copies: [],
    });
    expect(sent[3]?.body).toEqual({ assignee_ids: [0] });
  });

  test('canAssign asks whether the user is a project member', async () => {
    const { provider } = gitlabReplay([
      reply('GET', '/api/v4/users?username=jack_smith', 200, [{ id: 5, username: 'jack_smith' }]),
      reply('GET', `${project}/members/all/5`, 200, { id: 5, username: 'jack_smith' }),
      reply('GET', '/api/v4/users?username=outsider', 200, [{ id: 6, username: 'outsider' }]),
      reply('GET', `${project}/members/all/6`, 404, { message: '404 Not found' }),
      reply('GET', '/api/v4/users?username=nobody', 200, []),
    ]);
    expect(await provider.canAssign({ connection: gitlab, login: 'jack_smith' })).toBe(true);
    expect(await provider.canAssign({ connection: gitlab, login: 'outsider' })).toBe(false);
    expect(await provider.canAssign({ connection: gitlab, login: 'nobody' })).toBe(false);
  });
});

describe('GitHub issues webhooks for assignees and types', () => {
  const signed = (payload: unknown) => {
    const rawBody = JSON.stringify(payload);
    const signature = `sha256=${createHmac('sha256', 's').update(rawBody).digest('hex')}`;
    return {
      headers: new Headers({ 'x-github-event': 'issues', 'x-hub-signature-256': signature }),
      rawBody,
    };
  };
  const repository = { id: 1, full_name: 'acme/app', name: 'app', owner: { login: 'acme' } };
  const sender = { login: 'octocat', id: 1 };
  const assignee = { login: 'hubot', id: 2 };
  const type = { id: 1, node_id: 'IT_1', name: 'Bug', description: null, color: 'red' };

  test('assigned, unassigned, typed, and untyped each queue a pull of the issue', () => {
    const payloads = [
      { action: 'assigned', assignee },
      { action: 'unassigned', assignee },
      { action: 'typed', type },
      { action: 'untyped', type },
    ];
    for (const extra of payloads) {
      const payload = { ...extra, issue: githubIssue(), repository, sender };
      expect(parseGitHubWebhook(signed(payload))).toEqual({ kind: 'issue', externalId: '12' });
    }
  });
});

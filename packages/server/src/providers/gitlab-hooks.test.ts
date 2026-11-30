import { describe, expect, test } from 'bun:test';
import { createGitLabProvider } from './gitlab.ts';
import { type Exchange, replayFetch } from './replay.ts';

const hooks = '/api/v4/projects/acme%2Fapp/hooks';
const url = 'https://tail.example.com/webhooks/gitlab/1';
const connection = {
  baseUrl: 'https://gitlab.com',
  repo: 'acme/app',
  auth: { kind: 'token' as const, token: 'glpat-x' },
};

const reply = (method: string, path: string, status: number, body: unknown): Exchange => ({
  method,
  path,
  requestBody: null,
  status,
  headers: { 'content-type': 'application/json' },
  body,
});

/** Shaped like the example in GitLab's project webhooks API reference. */
const hook = (extra: object = {}) => ({
  id: 7,
  url,
  push_events: false,
  issues_events: true,
  note_events: true,
  merge_requests_events: true,
  milestone_events: true,
  enable_ssl_verification: true,
  ...extra,
});

function ensure(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  const gitlab = createGitLabProvider({ fetch: replay.fetch });
  return { replay, result: gitlab.ensureWebhook({ connection, url, secret: 'whsec' }) };
}

describe('GitLab webhook setup', () => {
  test('a hook with every trigger Tail needs is left alone', async () => {
    const { replay, result } = ensure([reply('GET', hooks, 200, [hook()])]);
    expect(await result).toBe('exists');
    expect(replay.remaining()).toBe(0);
  });

  test('a hook added before milestone events gains them and keeps its token', async () => {
    const updating = ensure([
      reply('GET', hooks, 200, [hook({ milestone_events: false, note_events: false })]),
      reply('PUT', `${hooks}/7`, 200, hook()),
    ]);
    expect(await updating.result).toBe('updated');
    expect(updating.replay.sent[1]?.body).toEqual({
      url,
      issues_events: true,
      note_events: true,
      merge_requests_events: true,
      milestone_events: true,
    });
  });

  test('a hook GitLab says has no secret token gets Tail’s', async () => {
    const { replay, result } = ensure([
      reply('GET', hooks, 200, [hook({ token_present: false })]),
      reply('PUT', `${hooks}/7`, 200, hook()),
    ]);
    expect(await result).toBe('updated');
    expect(replay.sent[1]?.body).toMatchObject({ url, token: 'whsec' });
  });

  test('a project without Tail’s hook gets one', async () => {
    const { replay, result } = ensure([
      reply('GET', hooks, 200, [hook({ id: 3, url: 'https://other.example.com' })]),
      reply('POST', hooks, 201, hook()),
    ]);
    expect(await result).toBe('created');
    expect(replay.sent[1]?.body).toMatchObject({ url, token: 'whsec', milestone_events: true });
  });
});

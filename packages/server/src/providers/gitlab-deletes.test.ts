import { describe, expect, test } from 'bun:test';
import { createGitLabProvider } from './gitlab.ts';
import { parseGitLabWebhook } from './gitlab-webhook.ts';
import { type Exchange, replayFetch } from './replay.ts';

const project = '/api/v4/projects/acme%2Fapp';
const connection = {
  baseUrl: 'https://gitlab.com',
  repo: 'acme/app',
  auth: { kind: 'token' as const, token: 'glpat-x' },
};

const reply = (method: string, path: string, status: number, body: unknown = null): Exchange => ({
  method,
  path,
  requestBody: null,
  status,
  headers: body === null ? {} : { 'content-type': 'application/json' },
  body,
});

/** Shaped like the single issue example in GitLab's issues API reference. */
const issue = (extra: object = {}) => ({
  id: 92,
  iid: 17,
  project_id: 5,
  web_url: 'https://gitlab.com/acme/app/-/issues/17',
  title: 'Crash on start',
  description: '',
  state: 'opened',
  labels: [],
  confidential: false,
  moved_to_id: null,
  updated_at: '2026-11-29T12:00:00Z',
  ...extra,
});

function replaying(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, gitlab: createGitLabProvider({ fetch: replay.fetch }) };
}

describe('GitLab issue deletion and moves', () => {
  test('a 404 reads as deleted, a moved issue as transferred, a confidential one as hidden', async () => {
    const { gitlab } = replaying([
      reply('GET', `${project}/issues/17`, 404, { message: '404 Not found' }),
      reply('GET', `${project}/issues/17`, 200, issue({ state: 'closed', moved_to_id: 1093 })),
      reply('GET', `${project}/issues/17`, 200, issue({ confidential: true })),
      reply('GET', `${project}/issues/17`, 200, issue()),
    ]);
    const gone = () => gitlab.issueGone({ connection, externalId: '17' });
    expect(await gone()).toEqual({ kind: 'deleted' });
    expect(await gone()).toEqual({ kind: 'transferred', repo: null, externalId: null });
    expect(await gone()).toEqual({ kind: 'hidden' });
    expect(await gone()).toBeNull();
  });

  test('a moved issue left behind is not synced', async () => {
    const { gitlab } = replaying([
      reply('GET', `${project}/issues/17`, 200, issue({ state: 'closed', moved_to_id: 1093 })),
    ]);
    expect(await gitlab.getIssue({ connection, externalId: '17' })).toBeNull();
  });

  test('a refused token or an outage is thrown, never read as a deletion', async () => {
    const { gitlab } = replaying([
      reply('GET', `${project}/issues/17`, 401, { message: '401 Unauthorized' }),
      reply('GET', `${project}/issues/17`, 503, { message: 'unavailable' }),
    ]);
    const gone = () => gitlab.issueGone({ connection, externalId: '17' });
    await expect(gone()).rejects.toMatchObject({ kind: 'auth' });
    await expect(gone()).rejects.toMatchObject({ kind: 'unavailable' });
  });

  test('deletes an issue; one already gone is deleted and a 403 is a refusal', async () => {
    const { gitlab } = replaying([
      reply('DELETE', `${project}/issues/17`, 204),
      reply('DELETE', `${project}/issues/17`, 404, { message: '404 Issue Not Found' }),
      reply('DELETE', `${project}/issues/17`, 403, { message: '403 Forbidden' }),
    ]);
    const remove = () => gitlab.deleteIssue({ connection, externalId: '17' });
    expect(await remove()).toBe('deleted');
    expect(await remove()).toBe('deleted');
    expect(await remove()).toBe('refused');
  });

  test('deletes a note, a note already gone counts as deleted, and a 403 is a refusal', async () => {
    const { gitlab, remaining } = replaying([
      reply('DELETE', `${project}/issues/17/notes/1241`, 204),
      reply('DELETE', `${project}/issues/17/notes/1242`, 404, { message: '404 Not found' }),
      reply('DELETE', `${project}/issues/17/notes/1243`, 403, { message: '403 Forbidden' }),
    ]);
    const remove = (externalId: string) =>
      gitlab.deleteComment({ connection, issueExternalId: '17', externalId });
    expect(await remove('1241')).toBe('deleted');
    expect(await remove('1242')).toBe('deleted');
    expect(await remove('1243')).toBe('refused');
    expect(remaining()).toBe(0);
  });
});

describe('GitLab note edits', () => {
  test('an edited note on an issue queues a pull of the issue', () => {
    const payload = {
      object_kind: 'note',
      event_type: 'note',
      user: { id: 1, name: 'Administrator', username: 'root' },
      project_id: 5,
      object_attributes: {
        id: 1241,
        internal: false,
        note: 'Hello world, edited',
        noteable_type: 'Issue',
        author_id: 1,
        created_at: '2015-05-17T17:06:40.000Z',
        updated_at: '2015-05-17T17:09:12.000Z',
        project_id: 5,
        noteable_id: 92,
        system: false,
        action: 'update',
        url: 'http://example.com/gitlab-org/gitlab-test/issues/17#note_1241',
      },
      issue: { id: 92, iid: 17, title: 'test', state: 'closed', confidential: false },
    };
    const request = {
      headers: new Headers({ 'x-gitlab-event': 'Note Hook' }),
      rawBody: JSON.stringify(payload),
    };
    expect(parseGitLabWebhook(request)).toEqual({
      kind: 'comment',
      issueExternalId: '17',
      externalId: '1241',
    });
  });
});

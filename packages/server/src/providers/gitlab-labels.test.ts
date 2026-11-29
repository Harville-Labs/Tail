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

/** Shaped like the examples in GitLab's project labels API reference. */
const label = (id: number, name: string, color: string, isProjectLabel = true) => ({
  id,
  name,
  color,
  text_color: '#FFFFFF',
  description: name === 'bug' ? 'Bug reported by user' : null,
  open_issues_count: 1,
  closed_issues_count: 0,
  open_merge_requests_count: 1,
  subscribed: false,
  priority: 10,
  is_project_label: isProjectLabel,
});

function replaying(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, gitlab: createGitLabProvider({ fetch: replay.fetch }) };
}

describe('GitLab labels and milestone deletion', () => {
  test('lists project and group labels; a group label is read-only', async () => {
    const { gitlab, sent } = replaying([
      reply('GET', `${project}/labels?per_page=100&page=1`, 200, [
        label(1, 'bug', '#D9534F'),
        label(4, 'docs', '#F0AD4E', false),
      ]),
    ]);
    expect(await gitlab.listLabels({ connection })).toEqual([
      {
        externalId: '1',
        fields: { name: 'bug', color: '#d9534f', description: 'Bug reported by user' },
      },
      {
        externalId: '4',
        fields: { name: 'docs', color: '#f0ad4e', description: '' },
        readOnly: true,
      },
    ]);
    expect(sent[0]?.authorization).toBe('Bearer glpat-x');
  });

  test('creates a label, and renames one by its id with new_name', async () => {
    const { gitlab, sent } = replaying([
      reply('POST', `${project}/labels`, 201, label(9, 'feature', '#5843ad')),
      reply('PUT', `${project}/labels/9`, 200, label(9, 'enhancement', '#5843ad')),
    ]);
    await gitlab.createLabel({
      connection,
      fields: { name: 'feature', color: '#5843ad', description: 'New things' },
    });
    const renamed = await gitlab.updateLabel({
      connection,
      externalId: '9',
      name: 'feature',
      patch: { name: 'enhancement', description: '' },
    });
    expect(renamed.fields.name).toBe('enhancement');
    expect(sent.map((r) => r.body)).toEqual([
      { name: 'feature', color: '#5843ad', description: 'New things' },
      { new_name: 'enhancement', description: '' },
    ]);
  });

  test('deleting a label or milestone that is already gone counts as deleted', async () => {
    const { gitlab, sent } = replaying([
      reply('DELETE', `${project}/labels/9`, 204),
      reply('DELETE', `${project}/labels/9`, 404, { message: '404 Label Not Found' }),
      reply('DELETE', `${project}/milestones/12`, 204),
      reply('DELETE', `${project}/milestones/12`, 404, { message: '404 Milestone Not Found' }),
    ]);
    await gitlab.deleteLabel({ connection, externalId: '9', name: 'feature' });
    await gitlab.deleteLabel({ connection, externalId: '9', name: 'feature' });
    await gitlab.deleteMilestone({ connection, externalId: '12' });
    await gitlab.deleteMilestone({ connection, externalId: '12' });
    expect(sent).toHaveLength(4);
  });

  test('an id that is not a number is refused before any request', async () => {
    const { gitlab, sent } = replaying([]);
    await expect(
      gitlab.deleteLabel({ connection, externalId: '../hooks', name: 'x' }),
    ).rejects.toMatchObject({ kind: 'invalid' });
    await expect(gitlab.deleteMilestone({ connection, externalId: '1/x' })).rejects.toMatchObject({
      kind: 'invalid',
    });
    expect(sent).toEqual([]);
  });
});

describe('GitLab Milestone Hook', () => {
  const deliver = (event: string, payload: unknown) =>
    parseGitLabWebhook({
      headers: new Headers({ 'x-gitlab-event': event }),
      rawBody: JSON.stringify(payload),
    });
  const attributes = {
    id: 61,
    iid: 10,
    title: 'v1.0',
    description: 'First stable release',
    state: 'active',
    due_date: '2025-06-30',
    project_id: 1,
  };

  test('queues a milestone merge with the action at the top level or in the attributes', () => {
    const topLevel = {
      object_kind: 'milestone',
      event_type: 'milestone',
      object_attributes: attributes,
      action: 'create',
    };
    const nested = {
      object_kind: 'milestone',
      event_type: 'milestone',
      object_attributes: { ...attributes, action: 'close' },
    };
    expect(deliver('Milestone Hook', topLevel)).toEqual({ kind: 'milestones' });
    expect(deliver('Milestone Hook', nested)).toEqual({ kind: 'milestones' });
  });

  test('a payload that is not a milestone is ignored', () => {
    expect(deliver('Milestone Hook', { object_kind: 'issue' }).kind).toBe('ignored');
  });
});

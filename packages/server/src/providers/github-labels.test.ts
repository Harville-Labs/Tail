import { describe, expect, test } from 'bun:test';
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

/** Shaped like the examples in GitHub's REST reference for labels. */
const label = (id: number, name: string, color: string, description: string | null) => ({
  id,
  node_id: 'MDU6TGFiZWwyMDgwNDU5NDY=',
  url: `https://api.github.com/repos/acme/app/labels/${encodeURIComponent(name)}`,
  name,
  description,
  color,
  default: false,
});

function replaying(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, github: createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() }) };
}

describe('GitHub labels and milestone deletion', () => {
  test('lists every label with a # color and an empty description for none', async () => {
    const { github, sent } = replaying([
      reply('GET', '/repos/acme/app/labels?per_page=100', 200, [
        label(208045946, 'bug', 'F29513', "Something isn't working"),
        label(208045947, 'good first issue', '7057ff', null),
      ]),
    ]);
    expect(await github.listLabels({ connection })).toEqual([
      {
        externalId: '208045946',
        fields: { name: 'bug', color: '#f29513', description: "Something isn't working" },
      },
      {
        externalId: '208045947',
        fields: { name: 'good first issue', color: '#7057ff', description: '' },
      },
    ]);
    expect(sent[0]?.authorization).toBe('token ghs_installation');
  });

  test('creates a label with its color written without the #', async () => {
    const { github, sent } = replaying([
      reply('POST', '/repos/acme/app/labels', 201, label(1, 'bug', 'f29513', 'Broken')),
    ]);
    const created = await github.createLabel({
      connection,
      fields: { name: 'bug', color: '#f29513', description: 'Broken' },
    });
    expect(created.externalId).toBe('1');
    expect(sent[0]?.body).toEqual({ name: 'bug', color: 'f29513', description: 'Broken' });
  });

  test('a rename addresses the label by its current name and sends new_name', async () => {
    const { github, sent } = replaying([
      reply(
        'PATCH',
        '/repos/acme/app/labels/good%20first%20issue',
        200,
        label(2, 'starter', '7057ff', ''),
      ),
    ]);
    const renamed = await github.updateLabel({
      connection,
      externalId: '2',
      name: 'good first issue',
      patch: { name: 'starter' },
    });
    expect(renamed.fields.name).toBe('starter');
    expect(sent[0]?.body).toEqual({ new_name: 'starter' });
  });

  test('a rename onto a name the repository has is refused as invalid', async () => {
    const { github } = replaying([
      reply('PATCH', '/repos/acme/app/labels/bug', 422, {
        message: 'Validation Failed',
        errors: [{ resource: 'Label', code: 'already_exists', field: 'name' }],
      }),
    ]);
    const rename = github.updateLabel({
      connection,
      externalId: '1',
      name: 'bug',
      patch: { name: 'defect' },
    });
    await expect(rename).rejects.toMatchObject({ kind: 'invalid' });
  });

  test('deleting a label or milestone that is already gone counts as deleted', async () => {
    const { github, sent } = replaying([
      reply('DELETE', '/repos/acme/app/labels/bug', 204),
      reply('DELETE', '/repos/acme/app/labels/bug', 404, { message: 'Not Found' }),
      reply('DELETE', '/repos/acme/app/milestones/3', 204),
      reply('DELETE', '/repos/acme/app/milestones/3', 404, { message: 'Not Found' }),
    ]);
    await github.deleteLabel({ connection, externalId: '1', name: 'bug' });
    await github.deleteLabel({ connection, externalId: '1', name: 'bug' });
    await github.deleteMilestone({ connection, externalId: '3' });
    await github.deleteMilestone({ connection, externalId: '3' });
    expect(sent.map((r) => [r.method, r.path])).toEqual([
      ['DELETE', '/repos/acme/app/labels/bug'],
      ['DELETE', '/repos/acme/app/labels/bug'],
      ['DELETE', '/repos/acme/app/milestones/3'],
      ['DELETE', '/repos/acme/app/milestones/3'],
    ]);
  });

  test('a refused milestone deletion is an error, not a deletion', async () => {
    const { github } = replaying([
      reply('DELETE', '/repos/acme/app/milestones/3', 403, { message: 'Forbidden' }),
    ]);
    const deletion = github.deleteMilestone({ connection, externalId: '3' });
    await expect(deletion).rejects.toBeInstanceOf(ProviderError);
    await expect(deletion).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('GitHub label and milestone webhooks', () => {
  const deliver = (event: string, payload: unknown) =>
    parseGitHubWebhook({
      headers: new Headers({ 'x-github-event': event }),
      rawBody: JSON.stringify(payload),
    });
  const repository = { id: 1, full_name: 'acme/app' };
  const installation = { id: 7 };

  test('every label action queues a label merge', () => {
    for (const action of ['created', 'edited', 'deleted']) {
      const payload = {
        action,
        label: label(208045946, 'bug', 'f29513', null),
        ...(action === 'edited' && { changes: { name: { from: 'defect' } } }),
        repository,
        installation,
      };
      expect(deliver('label', payload)).toEqual({ kind: 'labels' });
    }
  });

  test('every milestone action queues a milestone merge', () => {
    for (const action of ['created', 'edited', 'closed', 'opened', 'deleted']) {
      const payload = {
        action,
        milestone: { id: 1002604, number: 1, title: 'v1.0', state: 'open' },
        repository,
        installation,
      };
      expect(deliver('milestone', payload)).toEqual({ kind: 'milestones' });
    }
  });

  test('a label or milestone payload without its object is ignored', () => {
    expect(deliver('label', { action: 'created', repository }).kind).toBe('ignored');
    expect(deliver('milestone', { action: 'deleted', repository }).kind).toBe('ignored');
  });
});

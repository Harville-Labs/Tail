import { describe, expect, test } from 'bun:test';
import { createGitLabProvider } from './gitlab.ts';

const gitlab = createGitLabProvider({ fetch });
const secret = 'webhook-secret';

const delivery = (event: string, payload: unknown, token: string | null = secret) => {
  const headers = new Headers({ 'x-gitlab-event': event });
  if (token !== null) headers.set('x-gitlab-token', token);
  return { headers, rawBody: JSON.stringify(payload) };
};

const note = (attributes: object, issue: object | undefined = { iid: 4 }) => ({
  object_kind: 'note',
  event_type: 'note',
  object_attributes: {
    id: 77,
    noteable_type: 'Issue',
    system: false,
    internal: false,
    ...attributes,
  },
  ...(issue && { issue }),
});

describe('GitLab webhooks', () => {
  test('only a delivery carrying the integration’s token verifies', () => {
    const request = delivery('Issue Hook', { object_attributes: { iid: 1 } });
    expect(gitlab.verifyWebhook({ request, secret })).toBe(true);
    expect(gitlab.verifyWebhook({ request, secret: 'other' })).toBe(false);
    expect(
      gitlab.verifyWebhook({ request: delivery('Issue Hook', {}, `${secret}x`), secret }),
    ).toBe(false);
    expect(gitlab.verifyWebhook({ request: delivery('Issue Hook', {}, null), secret })).toBe(false);
    expect(gitlab.verifyWebhook({ request: delivery('Issue Hook', {}, ''), secret })).toBe(false);
  });

  test('issue and note hooks name the issue', () => {
    const issue = delivery('Issue Hook', { object_attributes: { iid: 4, action: 'update' } });
    expect(gitlab.parseWebhook({ request: issue })).toEqual({ kind: 'issue', externalId: '4' });
    expect(gitlab.parseWebhook({ request: delivery('Note Hook', note({})) })).toEqual({
      kind: 'comment',
      issueExternalId: '4',
      externalId: '77',
    });
  });

  test('private, system, and non-issue events are ignored', () => {
    const ignored = [
      delivery('Issue Hook', { object_attributes: { iid: 4, confidential: true } }),
      delivery('Confidential Issue Hook', { object_attributes: { iid: 4 } }),
      delivery('Note Hook', note({ system: true })),
      delivery('Note Hook', note({ internal: true })),
      delivery('Note Hook', { ...note({}), event_type: 'confidential_note' }),
      delivery('Note Hook', note({}, { iid: 4, confidential: true })),
      delivery('Note Hook', note({ noteable_type: 'MergeRequest' }, undefined)),
      delivery('Push Hook', { ref: 'main' }),
      { headers: new Headers({ 'x-gitlab-event': 'Issue Hook' }), rawBody: 'not json' },
    ];
    for (const request of ignored) {
      expect(gitlab.parseWebhook({ request }).kind).toBe('ignored');
    }
  });
});

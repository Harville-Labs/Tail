import { describe, expect, test } from 'bun:test';
import { type Exchange, replayFetch } from '../providers/replay.ts';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ForbiddenError, InvalidInputError } from './errors.ts';

let current = replayFetch([]);
const delegate = Object.assign(
  (input: string | URL | Request, init?: RequestInit) => current.fetch(input, init),
  { preconnect: fetch.preconnect },
) as typeof fetch;

const json = { 'content-type': 'application/json' };
const PROJECTS =
  '/api/v4/projects?membership=true&min_access_level=15&order_by=last_activity_at&per_page=100';

/** GitLab's documented responses for a service account's token. */
const account: Exchange[] = [
  {
    method: 'GET',
    path: '/api/v4/user',
    requestBody: null,
    status: 200,
    headers: json,
    body: { id: 81, username: 'service_account_group_42_tail', name: 'Tail', bot: true },
  },
  {
    method: 'GET',
    path: PROJECTS,
    requestBody: null,
    status: 200,
    headers: json,
    body: [
      {
        id: 3,
        path_with_namespace: 'acme/web-app',
        name_with_namespace: 'Acme / Web app',
        web_url: 'https://gitlab.com/acme/web-app',
        permissions: { project_access: null, group_access: { access_level: 40 } },
      },
      {
        id: 4,
        path_with_namespace: 'acme/docs',
        name_with_namespace: 'Acme / Docs',
        web_url: 'https://gitlab.com/acme/docs',
        permissions: { project_access: { access_level: 20 }, group_access: null },
      },
    ],
  },
];

describe.skipIf(!testDatabaseUrl)('first-run setup', () => {
  const t = useTestDatabase({ fetch: delegate });

  test('is due for an admin of an empty instance until they skip it', async () => {
    const env = t();
    const admin = await createUser(env.db, { instanceRole: 'admin' });
    const user = await createUser(env.db);
    expect(await env.services.setup.due(admin)).toBe(true);
    expect(await env.services.setup.due(user)).toBe(false);
    await expect(env.services.setup.dismiss(user)).rejects.toThrow(ForbiddenError);
    await env.services.setup.dismiss(admin);
    await env.services.setup.dismiss(admin);
    expect(await env.services.setup.due(admin)).toBe(false);
    const other = await createUser(env.db, { instanceRole: 'admin' });
    expect(await env.services.setup.due(other)).toBe(true);
    await env.services.projects.create(user, { key: 'ONE', name: 'One' });
    expect(await env.services.setup.due(other)).toBe(false);
  });

  test('a GitLab token is checked live: who it is and the projects it can sync, by role', async () => {
    const env = t();
    const admin = await createUser(env.db, { instanceRole: 'admin' });
    current = replayFetch(account);
    const checked = await env.services.integrations.checkGitLab(admin, null, {
      baseUrl: 'https://gitlab.com/',
      token: 'glpat-service',
    });
    expect(checked).toEqual({
      username: 'service_account_group_42_tail',
      name: 'Tail',
      projects: [
        {
          path: 'acme/web-app',
          name: 'Acme / Web app',
          url: 'https://gitlab.com/acme/web-app',
          accessLevel: 40,
          role: 'Maintainer',
        },
        {
          path: 'acme/docs',
          name: 'Acme / Docs',
          url: 'https://gitlab.com/acme/docs',
          accessLevel: 20,
          role: 'Reporter',
        },
      ],
    });
    expect(current.sent[0]?.authorization).toBe('Bearer glpat-service');
  });

  test('a token GitLab refuses gets a message about the token, not an HTTP status', async () => {
    const env = t();
    const admin = await createUser(env.db, { instanceRole: 'admin' });
    current = replayFetch([
      { ...account[0], status: 401, body: { message: '401 Unauthorized' } } as Exchange,
    ]);
    const error = await env.services.integrations
      .checkGitLab(admin, null, { token: 'glpat-expired' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidInputError);
    expect(String((error as Error).message)).toContain('refused the token');
  });

  test('finishing creates the first project and connects the chosen GitLab projects', async () => {
    const env = t();
    const admin = await createUser(env.db, { instanceRole: 'admin' });
    const hooks = '/api/v4/projects/acme%2Fweb-app/hooks';
    current = replayFetch([
      { method: 'GET', path: hooks, requestBody: null, status: 200, headers: json, body: [] },
      {
        method: 'POST',
        path: hooks,
        requestBody: null,
        status: 201,
        headers: json,
        body: { id: 1 },
      },
    ]);
    const { project, connectError } = await env.services.setup.finish(admin, {
      name: 'Web app',
      key: 'WA',
      connect: { provider: 'gitlab', token: 'glpat-service', repos: ['acme/web-app'] },
    });
    expect(connectError).toBeNull();
    expect(project).toMatchObject({ key: 'WA', name: 'Web app' });
    const [integration] = await env.services.integrations.list(admin, project.id);
    expect(integration).toMatchObject({ provider: 'gitlab', repo: 'acme/web-app' });
    expect(current.sent[1]?.body).toMatchObject({
      url: `${env.config.origin}/webhooks/gitlab/${integration?.id}`,
      issues_events: true,
      note_events: true,
      merge_requests_events: true,
      milestone_events: true,
      push_events: false,
    });
    expect(await env.services.setup.due(admin)).toBe(false);
  });

  test('a webhook GitLab will not add leaves the integration with the manual steps', async () => {
    const env = t();
    const admin = await createUser(env.db, { instanceRole: 'admin' });
    const project = await env.services.projects.create(admin, { key: 'DOCS', name: 'Docs' });
    const { integration } = await env.services.integrations.create(admin, project.id, {
      provider: 'gitlab',
      repo: 'acme/docs',
      token: 'glpat-reporter',
    });
    current = replayFetch([
      {
        method: 'GET',
        path: '/api/v4/projects/acme%2Fdocs/hooks',
        requestBody: null,
        status: 403,
        headers: json,
        body: { message: '403 Forbidden' },
      },
    ]);
    expect(await env.services.integrations.ensureWebhook(admin, integration.id)).toEqual({
      failed: 'The token may not manage webhooks, which needs the Maintainer role.',
    });
  });
});

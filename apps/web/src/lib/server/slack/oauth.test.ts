import { describe, expect, test } from 'bun:test';
import { createSigner, createSlackApi } from '@tail/server';
import { createUser, fakeSlack, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { finishInstall, type OAuthDeps, startInstall } from './oauth.ts';

describe.skipIf(!testDatabaseUrl)('Slack OAuth install', () => {
  const t = useTestDatabase();

  async function setup() {
    const env = t();
    const slack = fakeSlack();
    const deps: OAuthDeps = {
      services: env.services,
      slack: createSlackApi({ apiUrl: slack.apiUrl, fetch: slack.fetch }),
      signer: createSigner(Buffer.alloc(32, 4)),
      origin: 'https://tail.example',
      slackConfig: { signingSecret: 's', clientId: 'client-1', clientSecret: 'secret-1' },
    };
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'SHOP', name: 'Shop' });
    return { env, slack, deps, owner, project };
  }

  test('a maintainer installs the app and Tail stores the workspace with its bot token sealed', async () => {
    const { env, slack, deps, owner, project } = await setup();
    const authorize = new URL(await startInstall(deps, owner, 'SHOP'));
    expect(authorize.origin + authorize.pathname).toBe('https://slack.test/oauth/v2/authorize');
    expect(authorize.searchParams.get('scope')).toBe(
      'commands,chat:write,chat:write.public,users:read,users:read.email',
    );
    expect(authorize.searchParams.get('redirect_uri')).toBe(
      'https://tail.example/integrations/slack/oauth',
    );

    const back = new URLSearchParams({
      code: 'good-code',
      state: authorize.searchParams.get('state') ?? '',
    });
    expect(await finishInstall(deps, owner, back)).toBe(
      '/projects/SHOP/settings/notifications?slack=connected',
    );
    expect(slack.named('oauth.v2.access')[0]?.args).toMatchObject({
      client_id: 'client-1',
      client_secret: 'secret-1',
      code: 'good-code',
    });
    const workspace = await env.services.chat.findWorkspace('slack', 'T0FAKE');
    expect(workspace).toMatchObject({ name: 'Fake Team', botToken: 'xoxb-fake' });
    expect(await env.services.chat.listWorkspaces(owner, project.id)).toHaveLength(1);
  });

  test('state started by someone else, or by a non-maintainer, is refused', async () => {
    const { env, deps, owner, project } = await setup();
    const reporter = await createUser(env.db);
    await env.services.memberships.add(owner, project.id, {
      email: reporter.email,
      role: 'reporter',
    });
    await expect(startInstall(deps, reporter, 'SHOP')).rejects.toThrow('chat notifications');
    const state = new URL(await startInstall(deps, owner, 'SHOP')).searchParams.get('state') ?? '';
    await expect(
      finishInstall(deps, reporter, new URLSearchParams({ code: 'good-code', state })),
    ).rejects.toThrow('started by someone else');
  });
});

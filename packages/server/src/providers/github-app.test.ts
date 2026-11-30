import { describe, expect, test } from 'bun:test';
import { createGitHubAppClient, TOKEN_REFRESH_MARGIN_MS } from './github-app.ts';
import { fakeGitHubApp, testPrivateKey } from './github-app-fake.ts';
import {
  APP_EVENTS,
  appManifest,
  appSettingsUrl,
  githubApiUrl,
  installUrl,
  manifestFormUrl,
  missingEvents,
} from './github-app-manifest.ts';

describe('GitHub App manifest', () => {
  test('asks for issues write, pull requests and metadata read, the sync events, and the account-link callback', () => {
    const manifest = appManifest({ origin: 'https://tail.example.com/', suffix: 'k3x9' });
    expect(manifest).toMatchObject({
      name: 'Tail (tail.example.com) k3x9',
      url: 'https://tail.example.com',
      hook_attributes: { url: 'https://tail.example.com/webhooks/github', active: true },
      redirect_url: 'https://tail.example.com/integrations/github/manifest',
      setup_url: 'https://tail.example.com/integrations/github/setup',
      setup_on_update: true,
      callback_urls: ['https://tail.example.com/settings/account/github/callback'],
      public: false,
      default_permissions: {
        issues: 'write',
        pull_requests: 'read',
        contents: 'read',
        metadata: 'read',
      },
      default_events: [
        'issues',
        'issue_comment',
        'label',
        'milestone',
        'pull_request',
        'sub_issues',
        'issue_dependencies',
      ],
    });
  });

  test('keeps the name within GitHub’s 34 characters by shortening the host', () => {
    const { name } = appManifest({
      origin: 'https://issues.engineering.very-long-company-name.example',
      suffix: 'k3x9',
    });
    expect(name.length).toBeLessThanOrEqual(34);
    expect(name).toStartWith('Tail (issues.');
    expect(name).toEndWith(') k3x9');
  });

  test('posts to a personal account, an organization, or Enterprise Server', () => {
    expect(
      manifestFormUrl({ webUrl: 'https://github.com', organization: null, state: 'a.b' }),
    ).toBe('https://github.com/settings/apps/new?state=a.b');
    expect(
      manifestFormUrl({ webUrl: 'https://github.com', organization: 'acme', state: 's' }),
    ).toBe('https://github.com/organizations/acme/settings/apps/new?state=s');
    expect(
      manifestFormUrl({ webUrl: 'https://ghe.example/', organization: null, state: 's' }),
    ).toBe('https://ghe.example/settings/apps/new?state=s');
    expect(githubApiUrl('https://github.com')).toBe('https://api.github.com');
    expect(githubApiUrl('https://ghe.example/')).toBe('https://ghe.example/api/v3');
  });

  test('an app subscribed to every sync event is missing none', () => {
    expect(missingEvents([...APP_EVENTS, 'push'])).toEqual([]);
  });

  test('an app registered before label and milestone sync is missing those two', () => {
    expect(
      missingEvents([
        'issues',
        'issue_comment',
        'pull_request',
        'sub_issues',
        'issue_dependencies',
      ]),
    ).toEqual(['label', 'milestone']);
  });

  test('an app with no events is missing all of them, in manifest order', () => {
    expect(missingEvents([])).toEqual([...APP_EVENTS]);
  });

  test('the app settings link follows the owner: an organization or a personal account', () => {
    expect(
      appSettingsUrl({
        webUrl: 'https://github.com/',
        slug: 'tail-x',
        owner: { login: 'acme', type: 'Organization' },
      }),
    ).toBe('https://github.com/organizations/acme/settings/apps/tail-x');
    expect(
      appSettingsUrl({
        webUrl: 'https://ghe.example',
        slug: 'tail-x',
        owner: { login: 'ada', type: 'User' },
      }),
    ).toBe('https://ghe.example/settings/apps/tail-x');
  });

  test('the install link carries the state to the app’s new installation page', () => {
    expect(installUrl({ webUrl: 'https://github.com', slug: 'tail-x', state: 'a.b' })).toBe(
      'https://github.com/apps/tail-x/installations/new?state=a.b',
    );
  });
});

describe('installation tokens', () => {
  function client() {
    let clock = new Date('2026-11-29T12:00:00Z');
    const github = fakeGitHubApp({ now: () => clock });
    github.install(31, 'acme', ['acme/app']);
    const app = createGitHubAppClient({
      fetch: github.fetch,
      now: () => clock,
      load: async () => ({
        apiUrl: 'https://api.github.com',
        webUrl: 'https://github.com',
        appId: github.appId,
        slug: 'tail-example',
        privateKey: testPrivateKey,
        webhookSecret: 'secret',
      }),
    });
    return {
      github,
      app,
      advance: (ms: number) => {
        clock = new Date(clock.getTime() + ms);
      },
    };
  }

  test('one token is minted with the app JWT and reused until it nears expiry', async () => {
    const { github, app, advance } = client();
    const first = await app.installationToken(31);
    expect(await app.installationToken(31)).toBe(first);
    expect(github.minted()).toBe(1);
    const mint = github.calls.find((call) => call.path === '/app/installations/31/access_tokens');
    expect(mint?.authorization).toStartWith('bearer ');
    expect(app.cachedToken(31)).toBe(first);

    advance(60 * 60_000 - TOKEN_REFRESH_MARGIN_MS - 1000);
    expect(await app.installationToken(31)).toBe(first);
    advance(2000);
    expect(app.cachedToken(31)).toBeNull();
    const second = await app.installationToken(31);
    expect(second).not.toBe(first);
    expect(github.minted()).toBe(2);
  });

  test('an installation GitHub does not know is an auth error that says how to fix it', async () => {
    const { app } = client();
    const error = await app.installationToken(99).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'auth' });
    expect(String((error as Error).message)).toContain('Install the app again');
  });

  test('reads the installation and its repositories as the app and the installation', async () => {
    const { app } = client();
    expect(await app.installation(31)).toMatchObject({ installationId: 31, accountLogin: 'acme' });
    expect(await app.installation(32)).toBeNull();
    expect(await app.repositories(31)).toEqual([
      { fullName: 'acme/app', private: true, url: 'https://github.com/acme/app' },
    ]);
  });

  test('with no app stored, every call says an admin must create one', async () => {
    const app = createGitHubAppClient({ fetch, load: async () => null });
    await expect(app.installationToken(1)).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('reading the app', () => {
  test('reads the owner and subscribed events with the app JWT', async () => {
    const github = fakeGitHubApp();
    github.setEvents(['issues', 'issue_comment']);
    const app = createGitHubAppClient({
      fetch: github.fetch,
      load: async () => ({
        apiUrl: 'https://api.github.com',
        webUrl: 'https://github.com',
        appId: github.appId,
        slug: 'tail-example',
        privateKey: testPrivateKey,
        webhookSecret: 'secret',
      }),
    });
    expect(await app.app()).toEqual({
      slug: 'tail-example',
      owner: { login: 'acme', type: 'Organization' },
      events: ['issues', 'issue_comment'],
    });
    expect(github.calls.find((call) => call.path === '/app')?.authorization).toStartWith('bearer ');
  });
});

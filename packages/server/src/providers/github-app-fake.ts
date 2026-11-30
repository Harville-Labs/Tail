import { generateKeyPairSync } from 'node:crypto';
import { APP_EVENTS } from './github-app-manifest.ts';

/** An RSA key in the PEM form GitHub hands out, for signing app JWTs in tests. */
export const testPrivateKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();

type Installation = { id: number; account: string; createdAt: string; repos: string[] };

/**
 * The GitHub endpoints the app uses, answered in memory with the shapes GitHub documents:
 * manifest conversion, the app itself, installations, installation tokens, the installation's
 * repositories, and the app's webhook. Tests read `calls` to see what Tail sent.
 */
export function fakeGitHubApp(options: { appId?: number; now?: () => Date } = {}) {
  const appId = options.appId ?? 4242;
  const now = options.now ?? (() => new Date());
  const installations = new Map<number, Installation>();
  const calls: { method: string; path: string; authorization: string | null }[] = [];
  let minted = 0;
  let hookUrl: string | null = null;
  let events: string[] = [...APP_EVENTS];

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/v3/, '');
    calls.push({
      method: request.method,
      path,
      authorization: request.headers.get('authorization'),
    });
    const conversion = path.match(/^\/app-manifests\/([^/]+)\/conversions$/);
    if (conversion && request.method === 'POST') {
      if (conversion[1] !== 'good-code') return json({ message: 'Not Found' }, 404);
      return json(
        {
          id: appId,
          slug: 'tail-example',
          name: 'Tail (tail.example) abcd',
          owner: { login: 'acme' },
          html_url: 'https://github.com/apps/tail-example',
          client_id: 'Iv1.example',
          client_secret: 'client-secret-value',
          webhook_secret: 'webhook-secret-value',
          pem: testPrivateKey,
        },
        201,
      );
    }
    const installation = path.match(/^\/app\/installations\/(\d+)(\/access_tokens)?$/);
    if (installation) {
      const found = installations.get(Number(installation[1]));
      if (!found) return json({ message: 'Not Found' }, 404);
      if (installation[2] && request.method === 'POST') {
        minted += 1;
        return json(
          {
            token: `ghs_token_${found.id}_${minted}`,
            expires_at: new Date(now().getTime() + 60 * 60_000).toISOString(),
            permissions: {
              issues: 'write',
              metadata: 'read',
              pull_requests: 'read',
              contents: 'read',
            },
            repository_selection: 'selected',
          },
          201,
        );
      }
      return json({
        id: found.id,
        app_id: appId,
        account: { login: found.account, type: 'Organization' },
        html_url: `https://github.com/organizations/${found.account}/settings/installations/${found.id}`,
        created_at: found.createdAt,
        suspended_at: null,
      });
    }
    if (path === '/installation/repositories') {
      const token = request.headers.get('authorization')?.match(/ghs_token_(\d+)_/);
      const found = token ? installations.get(Number(token[1])) : undefined;
      if (!found) return json({ message: 'Bad credentials' }, 401);
      return json({
        total_count: found.repos.length,
        repositories: found.repos.map((name) => ({
          full_name: name,
          private: true,
          html_url: `https://github.com/${name}`,
        })),
      });
    }
    if (path === '/app' && request.method === 'GET') {
      return json({
        id: appId,
        slug: 'tail-example',
        owner: { login: 'acme', type: 'Organization' },
        name: 'Tail (tail.example) abcd',
        events,
      });
    }
    if (path === '/app/hook/config') return json({ url: hookUrl, content_type: 'json' });
    if (path === '/app/hook/deliveries') return json([]);
    return json({ message: `Not Found ${path}` }, 404);
  }

  return {
    appId,
    calls,
    minted: () => minted,
    fetch: Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request =
          input instanceof Request ? new Request(input, init) : new Request(String(input), init);
        const response = await handle(request);
        Object.defineProperty(response, 'url', { value: request.url });
        return response;
      },
      { preconnect: fetch.preconnect },
    ) as typeof fetch,
    install(id: number, account: string, repos: string[], createdAt = now()) {
      installations.set(id, { id, account, repos, createdAt: createdAt.toISOString() });
    },
    setHookUrl(url: string | null) {
      hookUrl = url;
    },
    /** The webhook events GitHub reports the app subscribed to. */
    setEvents(next: string[]) {
      events = next;
    },
  };
}

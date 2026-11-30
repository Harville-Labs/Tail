import { createAppAuth } from '@octokit/auth-app';
import { z } from 'zod';
import { call, httpStatus, octokit, parse, toProviderError } from './github-client.ts';
import { ProviderError } from './types.ts';

/** The stored GitHub App, with its secrets opened. */
export type GitHubAppCredentials = {
  apiUrl: string;
  webUrl: string;
  appId: number;
  slug: string;
  privateKey: string;
  webhookSecret: string;
};

/** What GitHub returns when it turns a manifest code into an app. */
const ConvertedApp = z.object({
  id: z.number().int(),
  slug: z.string().min(1),
  name: z.string().min(1),
  owner: z.object({ login: z.string() }).nullish(),
  html_url: z.string(),
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
  webhook_secret: z.string().min(1),
  pem: z.string().min(1),
});
export type ConvertedApp = z.infer<typeof ConvertedApp>;

const Installation = z.object({
  id: z.number().int(),
  app_id: z.number().int(),
  account: z.object({ login: z.string(), type: z.string() }).nullish(),
  html_url: z.string(),
  created_at: z.string(),
  suspended_at: z.string().nullish(),
});

export type InstallationInfo = {
  installationId: number;
  accountLogin: string;
  accountType: string;
  htmlUrl: string;
  createdAt: Date;
  suspendedAt: Date | null;
};

const Repository = z.object({ full_name: z.string(), private: z.boolean(), html_url: z.string() });
export type InstallationRepository = { fullName: string; private: boolean; url: string };

const AppInfo = z.object({
  slug: z.string(),
  owner: z.object({ login: z.string(), type: z.string() }).nullish(),
  events: z.array(z.string()),
});
export type AppInfo = {
  slug: string;
  owner: { login: string; type: string } | null;
  events: string[];
};

const HookConfig = z.object({ url: z.string().nullish() });
const Delivery = z.object({ status_code: z.number().int(), delivered_at: z.string() });

/** Installation tokens last an hour; one is minted again this long before it expires. */
export const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
const CREDENTIALS_TTL_MS = 30_000;

/**
 * Trades the code GitHub sends back from the manifest flow for the new app's id, keys, and
 * secrets. The request carries no authentication: the code is the proof, and it expires in an
 * hour.
 */
export async function convertManifest(input: {
  fetch: typeof fetch;
  apiUrl: string;
  code: string;
}): Promise<ConvertedApp> {
  const client = octokit({ baseUrl: input.apiUrl, fetch: input.fetch });
  try {
    const { data } = await client.request('POST /app-manifests/{code}/conversions', {
      code: input.code,
    });
    return parse(ConvertedApp, data);
  } catch (error) {
    if (httpStatus(error) === 404 || httpStatus(error) === 422) {
      throw new ProviderError(
        'invalid',
        'GitHub did not accept the app code. It is good for one hour and one use; start creating the app again.',
        { cause: error },
      );
    }
    throw toProviderError(error);
  }
}

/**
 * Installation tokens kept until shortly before they expire. `@octokit/auth-app` stores
 * `token|createdAt|expiresAt|...` under the installation id and trusts the cache to forget it in
 * time, so this cache reads the expiry back and drops a token near its end.
 */
export function installationTokenCache(now: () => Date) {
  const entries = new Map<string, string>();
  const expiresAt = (value: string) => Date.parse(value.split('|')[2] ?? '');
  const fresh = (key: string) => {
    const value = entries.get(key);
    if (value === undefined) return undefined;
    if (!(expiresAt(value) - now().getTime() > TOKEN_REFRESH_MARGIN_MS)) {
      entries.delete(key);
      return undefined;
    }
    return value;
  };
  return {
    scoped(prefix: string) {
      return {
        get: (key: string) => fresh(`${prefix}|${key}`) ?? '',
        set: (key: string, value: string) => {
          entries.set(`${prefix}|${key}`, value);
        },
      };
    },
    /** The token cached for an installation, or null when it has none or it is near expiry. */
    peek(prefix: string, installationId: number): string | null {
      return fresh(`${prefix}|${installationId}`)?.split('|')[0] ?? null;
    },
  };
}

export type GitHubAppClientOptions = {
  fetch: typeof fetch;
  /** Reads the stored app, or null when no instance admin has created one. */
  load: () => Promise<GitHubAppCredentials | null>;
  now?: () => Date;
};

/**
 * The instance's GitHub App: signs app JWTs, mints and caches installation tokens, and reads
 * installations and the app's own webhook.
 */
export function createGitHubAppClient(options: GitHubAppClientOptions) {
  const now = options.now ?? (() => new Date());
  const tokens = installationTokenCache(now);
  let loaded: { at: number; credentials: GitHubAppCredentials | null } | null = null;

  async function credentials(): Promise<GitHubAppCredentials> {
    if (!loaded || now().getTime() - loaded.at > CREDENTIALS_TTL_MS) {
      loaded = { at: now().getTime(), credentials: await options.load() };
    }
    if (!loaded.credentials) {
      throw new ProviderError(
        'auth',
        'This Tail instance has no GitHub App. An instance admin creates it under Admin → GitHub App, then the repository can be connected again.',
      );
    }
    return loaded.credentials;
  }

  function auth(app: GitHubAppCredentials) {
    const client = octokit({ baseUrl: app.apiUrl, fetch: options.fetch });
    return createAppAuth({
      appId: app.appId,
      privateKey: app.privateKey,
      request: client.request,
      cache: tokens.scoped(String(app.appId)),
    });
  }

  /** An Octokit authenticated as the app itself, for the `/app` endpoints. */
  async function asApp() {
    const app = await credentials();
    const { token } = await call(() => auth(app)({ type: 'app' }));
    return octokit({ baseUrl: app.apiUrl, fetch: options.fetch, token });
  }

  async function installationToken(installationId: number): Promise<string> {
    const app = await credentials();
    try {
      const result = await auth(app)({ type: 'installation', installationId });
      return result.token;
    } catch (error) {
      const status = httpStatus(error);
      if (status === 404 || status === 403 || status === 401) {
        throw new ProviderError(
          'auth',
          `GitHub has no installation ${installationId} of the Tail GitHub App, or it is suspended. Install the app again from the project's Integrations settings, then resume sync.`,
          { cause: error },
        );
      }
      throw toProviderError(error);
    }
  }

  return {
    credentials,
    installationToken,
    /** Drops the cached app, so a removed or replaced app is read again on the next call. */
    forget() {
      loaded = null;
    },
    /** The installation token in the cache, for reading its rate-limit budget. */
    cachedToken(installationId: number): string | null {
      const appId = loaded?.credentials?.appId;
      return appId === undefined ? null : tokens.peek(String(appId), installationId);
    },

    /** The installation, if it belongs to this app. */
    async installation(installationId: number): Promise<InstallationInfo | null> {
      const app = await credentials();
      const client = await asApp();
      try {
        const { data } = await call(() =>
          client.rest.apps.getInstallation({ installation_id: installationId }),
        );
        const row = parse(Installation, data);
        if (row.app_id !== app.appId) return null;
        return {
          installationId: row.id,
          accountLogin: row.account?.login ?? 'unknown',
          accountType: row.account?.type ?? 'User',
          htmlUrl: row.html_url,
          createdAt: new Date(row.created_at),
          suspendedAt: row.suspended_at ? new Date(row.suspended_at) : null,
        };
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'not_found') return null;
        throw error;
      }
    },

    /** Every repository the installation was granted. */
    async repositories(installationId: number): Promise<InstallationRepository[]> {
      const app = await credentials();
      const token = await installationToken(installationId);
      const client = octokit({ baseUrl: app.apiUrl, fetch: options.fetch, token });
      const rows = await call(() =>
        client.paginate(client.rest.apps.listReposAccessibleToInstallation, { per_page: 100 }),
      );
      return rows
        .map((row) => parse(Repository, row))
        .map((row) => ({ fullName: row.full_name, private: row.private, url: row.html_url }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
    },

    /** The app as GitHub has it now: its owner and the webhook events it is subscribed to. */
    async app(): Promise<AppInfo> {
      const client = await asApp();
      const { data } = await call(() => client.request('GET /app'));
      const row = parse(AppInfo, data);
      return { slug: row.slug, owner: row.owner ?? null, events: row.events };
    },

    /** Where the app sends webhooks, and how GitHub's latest delivery went. */
    async webhook(): Promise<{ url: string | null; lastStatus: number | null }> {
      const client = await asApp();
      const { data: config } = await call(() => client.request('GET /app/hook/config'));
      const { data: deliveries } = await call(() =>
        client.request('GET /app/hook/deliveries', { per_page: 1 }),
      );
      const latest = z.array(Delivery).safeParse(deliveries);
      return {
        url: parse(HookConfig, config).url ?? null,
        lastStatus: latest.success ? (latest.data[0]?.status_code ?? null) : null,
      };
    },
  };
}

export type GitHubAppClient = ReturnType<typeof createGitHubAppClient>;

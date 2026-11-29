import type { BetterAuthPlugin } from 'better-auth';
import { sql } from 'drizzle-orm';
import { type Auth, createAuth } from './auth.ts';
import { createBlobStore } from './blobs/index.ts';
import { discordNotifier } from './chat/discord/notifier.ts';
import { createNotify, type Notify } from './chat/notify.ts';
import { createSlackApi, type SlackApi } from './chat/slack/client.ts';
import { slackNotifier } from './chat/slack/notifier.ts';
import type { Config } from './config.ts';
import { createSecretBox, createSigner, deriveKey, type SecretBox, type Signer } from './crypto.ts';
import { connect, type Database } from './db/client.ts';
import { type Jobs, startJobs } from './jobs/index.ts';
import { createEmail, type Email, enqueueAccountEmail } from './mail/email.ts';
import { smtpMailer } from './mail/transport.ts';
import { withAttachmentLinks } from './providers/attachment-links.ts';
import { createGitHubAppClient } from './providers/github-app.ts';
import { meteredFetch } from './providers/metered-fetch.ts';
import { createProviders } from './providers/registry.ts';
import type { ProviderConnection } from './providers/types.ts';
import { createRateLimiter, type RateLimiter } from './rate-limit.ts';
import { createServices, loadGitHubAppCredentials, type Services } from './services/index.ts';
import { createSync, type Sync } from './sync/index.ts';

export type Runtime = {
  config: Config;
  db: Database;
  jobs: Jobs;
  services: Services;
  secrets: SecretBox;
  sync: Sync;
  notify: Notify;
  email: Email | null;
  slack: SlackApi;
  signer: Signer;
  auth: Auth;
  rateLimits: RateLimiter;
  healthy(): Promise<boolean>;
  close(): Promise<void>;
};

/** Connects to Postgres, starts pg-boss, and wires the services. Web and worker both boot here. */
export async function startRuntime(options: {
  config: Config;
  role: 'web' | 'worker';
  onError?: (error: Error) => void;
  authPlugins?: BetterAuthPlugin[];
}): Promise<Runtime> {
  const { config, role } = options;
  const handle = connect(config.databaseUrl);
  const jobs = await startJobs({
    databaseUrl: config.databaseUrl,
    role,
    ...(options.onError && { onError: options.onError }),
  });
  const db = handle.db;
  const secrets = createSecretBox(config.secretKey);
  const auth = createAuth({
    config,
    db,
    plugins: options.authPlugins ?? [],
    sendAccountEmail: (to, email) => enqueueAccountEmail(jobs, secrets, to, email),
  });
  const blobs = createBlobStore(config.storage);
  const metered = meteredFetch({ fetch: globalThis.fetch });
  const github = createGitHubAppClient({
    fetch: metered.fetch,
    load: () => loadGitHubAppCredentials(db, secrets),
  });
  const providers = withAttachmentLinks(
    createProviders({ fetch: metered.fetch, githubApp: github }),
    config.origin,
  );
  const services = createServices({
    db,
    jobs,
    secrets,
    auth,
    config,
    blobs,
    fetch: globalThis.fetch,
    providers,
    github,
  });
  const budget = (connection: ProviderConnection) => {
    const token =
      connection.auth.kind === 'token'
        ? connection.auth.token
        : connection.auth.installationId === null
          ? null
          : github.cachedToken(connection.auth.installationId);
    return token ? metered.budget(token) : null;
  };
  const slack = createSlackApi({ apiUrl: config.slackApiUrl });
  return {
    config,
    db,
    jobs,
    services,
    secrets,
    sync: createSync({
      db,
      jobs,
      services,
      secrets,
      providers,
      githubApp: github,
      config,
      origin: config.origin,
      budget,
    }),
    notify: createNotify({
      db,
      secrets,
      notifiers: {
        slack: slackNotifier(slack),
        discord: discordNotifier({ apiUrl: config.discordApiUrl, fetch: globalThis.fetch }),
      },
      origin: config.origin,
    }),
    email: config.mail
      ? createEmail({ db, jobs, secrets, mailer: smtpMailer(config.mail), config })
      : null,
    slack,
    signer: createSigner(deriveKey(config.secretKey, 'signed-links')),
    auth,
    rateLimits: createRateLimiter(db),
    async healthy() {
      try {
        await db.execute(sql`select 1`);
        return true;
      } catch {
        return false;
      }
    },
    async close() {
      await jobs.stop();
      await handle.close();
    },
  };
}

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
import { withAttachmentLinks } from './providers/attachment-links.ts';
import { createProviders } from './providers/registry.ts';
import { createServices, type Services } from './services/index.ts';
import { createSync, type Sync } from './sync/index.ts';

export type Runtime = {
  config: Config;
  db: Database;
  jobs: Jobs;
  services: Services;
  secrets: SecretBox;
  sync: Sync;
  notify: Notify;
  slack: SlackApi;
  signer: Signer;
  auth: Auth;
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
  const auth = createAuth({ config, db, plugins: options.authPlugins ?? [] });
  const blobs = createBlobStore(config.storage);
  const services = createServices({ db, jobs, secrets, auth, config, blobs });
  const providers = withAttachmentLinks(
    createProviders({ fetch: globalThis.fetch }),
    config.origin,
  );
  const slack = createSlackApi({ apiUrl: config.slackApiUrl });
  return {
    config,
    db,
    jobs,
    services,
    secrets,
    sync: createSync({ db, jobs, services, secrets, providers }),
    notify: createNotify({
      db,
      secrets,
      notifiers: {
        slack: slackNotifier(slack),
        discord: discordNotifier({ apiUrl: config.discordApiUrl, fetch: globalThis.fetch }),
      },
      origin: config.origin,
    }),
    slack,
    signer: createSigner(deriveKey(config.secretKey, 'signed-links')),
    auth,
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

import type { BetterAuthPlugin } from 'better-auth';
import { sql } from 'drizzle-orm';
import { type Auth, createAuth } from './auth.ts';
import type { Config } from './config.ts';
import { connect, type Database } from './db/client.ts';
import { type Jobs, startJobs } from './jobs/index.ts';
import { createServices, type Services } from './services/index.ts';

export type Runtime = {
  config: Config;
  db: Database;
  jobs: Jobs;
  services: Services;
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
  return {
    config,
    db: handle.db,
    jobs,
    services: createServices({ db: handle.db, jobs }),
    auth: createAuth({ config, db: handle.db, plugins: options.authPlugins ?? [] }),
    async healthy() {
      try {
        await handle.db.execute(sql`select 1`);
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

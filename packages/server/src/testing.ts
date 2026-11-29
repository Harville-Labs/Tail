import { afterAll, beforeAll, beforeEach } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstanceRole, UserActor, UserId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import { type Auth, createAuth } from './auth.ts';
import { type BlobStore, filesystemBlobStore } from './blobs/index.ts';
import { type Config, getConfig, loadConfig } from './config.ts';
import { createSecretBox, type SecretBox } from './crypto.ts';
import { connect, type Database } from './db/client.ts';
import { migrateDatabase } from './db/migrate.ts';
import { user } from './db/schema/index.ts';
import { type Jobs, startJobs } from './jobs/index.ts';
import { createServices, type Services } from './services/index.ts';

export const testDatabaseUrl = getConfig().testDatabaseUrl;

if (!testDatabaseUrl) {
  console.warn(
    'Skipping database tests: TEST_DATABASE_URL is not set. scripts/check.sh starts Postgres and sets it.',
  );
}

export type TestDb = {
  config: Config;
  db: Database;
  jobs: Jobs;
  secrets: SecretBox;
  services: Services;
  auth: Auth;
  blobs: BlobStore;
};

/**
 * Migrates the test database once per file and empties every table before each test. `env`
 * configures the services, for tests of features that settings turn on, such as email.
 */
export function useTestDatabase(
  options: { env?: Record<string, string | undefined> } = {},
): () => TestDb {
  let env: TestDb | undefined;
  let close: (() => Promise<void>) | undefined;
  beforeAll(async () => {
    if (!testDatabaseUrl) return;
    const handle = connect(testDatabaseUrl, { max: 4 });
    await migrateDatabase(handle.db);
    const jobs = await startJobs({ databaseUrl: testDatabaseUrl, role: 'web' });
    const secrets = createSecretBox(Buffer.alloc(32, 9));
    const config = loadConfig(options.env ?? {});
    const auth = createAuth({ config, db: handle.db });
    const root = await mkdtemp(join(tmpdir(), 'tail-test-blobs-'));
    const blobs = filesystemBlobStore(root);
    env = {
      config,
      db: handle.db,
      jobs,
      secrets,
      auth,
      blobs,
      services: createServices({ db: handle.db, jobs, secrets, auth, config, blobs }),
    };
    close = async () => {
      await jobs.stop();
      await handle.close();
      await rm(root, { recursive: true, force: true });
    };
  });
  beforeEach(async () => {
    if (!env) return;
    await env.db.execute(sql`
      do $$ declare t text;
      begin
        select string_agg(format('%I', tablename), ', ') into t
        from pg_tables where schemaname = 'public';
        execute 'truncate ' || t || ' cascade';
      end $$
    `);
    await env.jobs.boss.deleteAllJobs();
  });
  afterAll(async () => {
    await close?.();
  });
  return () => {
    if (!env) throw new Error('The test database is not ready. Is TEST_DATABASE_URL set?');
    return env;
  };
}

let counter = 0;

export async function createUser(
  db: Database,
  options: { name?: string; instanceRole?: InstanceRole; emailVerified?: boolean } = {},
): Promise<UserActor & { userId: UserId; email: string }> {
  counter += 1;
  const email = `user${counter}-${Date.now()}@example.test`;
  const [row] = await db
    .insert(user)
    .values({
      name: options.name ?? `User ${counter}`,
      email,
      instanceRole: options.instanceRole ?? 'user',
      emailVerified: options.emailVerified ?? false,
    })
    .returning({ id: user.id, instanceRole: user.instanceRole });
  if (!row) throw new Error('Inserting the test user returned no row.');
  return {
    kind: 'user',
    userId: row.id,
    instanceRole: row.instanceRole,
    via: 'web',
    scopes: ['read', 'write'],
    email,
  };
}

export { type DiscordCall, type FakeDiscord, fakeDiscord } from './chat/discord/fake-discord.ts';
export { type FakeSlack, fakeSlack, type SlackCall } from './chat/slack/fake-slack.ts';

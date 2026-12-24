import { afterAll, beforeAll, beforeEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InstanceRole, IntegrationId, ProjectId, UserActor, UserId } from "@tail/domain";
import { eq } from "drizzle-orm";
import { type Auth, createAuth } from "./auth.ts";
import { type BlobStore, filesystemBlobStore } from "./blobs/index.ts";
import { type Config, getConfig, loadConfig } from "./config.ts";
import { createSecretBox, type SecretBox } from "./crypto.ts";
import { connect, type Database } from "./db/client.ts";
import { emptyDatabase } from "./db/empty.ts";
import { migrateDatabase } from "./db/migrate.ts";
import {
  githubApps,
  githubInstallationProjects,
  githubInstallations,
  integrations,
  user,
} from "./db/schema/index.ts";
import { type Jobs, startJobs } from "./jobs/index.ts";
import type { GitHubAppClient } from "./providers/github-app.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import { createServices, type Services } from "./services/index.ts";
import { providerDeps } from "./test-providers.ts";

export const testDatabaseUrl = getConfig().testDatabaseUrl;

if (!testDatabaseUrl) {
  console.warn(
    "Skipping database tests: TEST_DATABASE_URL is not set. scripts/check.sh starts Postgres and sets it.",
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
  github: GitHubAppClient;
  fetch: typeof fetch;
  providers: ProviderRegistry;
};

/**
 * Migrates the test database once per file and empties every table before each test. `env`
 * configures the services, for tests of features that settings turn on, such as email.
 */
export function useTestDatabase(
  options: { env?: Record<string, string | undefined>; fetch?: typeof fetch } = {},
): () => TestDb {
  let env: TestDb | undefined;
  let close: (() => Promise<void>) | undefined;
  beforeAll(async () => {
    if (!testDatabaseUrl) return;
    const handle = connect(testDatabaseUrl, { max: 4 });
    await migrateDatabase(handle.db);
    const jobs = await startJobs({ databaseUrl: testDatabaseUrl, role: "web" });
    const secrets = createSecretBox(Buffer.alloc(32, 9));
    const config = loadConfig(options.env ?? {});
    const auth = createAuth({ config, db: handle.db });
    const root = await mkdtemp(join(tmpdir(), "tail-test-blobs-"));
    const blobs = filesystemBlobStore(root);
    const { fetch: testFetch, github, providers } = providerDeps(handle.db, secrets, options.fetch);
    env = {
      config,
      db: handle.db,
      jobs,
      secrets,
      auth,
      blobs,
      github,
      fetch: testFetch,
      providers,
      services: createServices({
        db: handle.db,
        jobs,
        secrets,
        auth,
        config,
        blobs,
        fetch: testFetch,
        providers,
        github,
      }),
    };
    close = async () => {
      await jobs.stop();
      await handle.close();
      await rm(root, { recursive: true, force: true });
    };
  });
  beforeEach(async () => {
    if (!env) return;
    await emptyDatabase(env.db);
    await env.jobs.boss.deleteAllJobs();
  });
  afterAll(async () => {
    await close?.();
  });
  return () => {
    if (!env) throw new Error("The test database is not ready. Is TEST_DATABASE_URL set?");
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
      instanceRole: options.instanceRole ?? "user",
      emailVerified: options.emailVerified ?? false,
    })
    .returning({ id: user.id, instanceRole: user.instanceRole });
  if (!row) throw new Error("Inserting the test user returned no row.");
  return {
    kind: "user",
    userId: row.id,
    instanceRole: row.instanceRole,
    via: "web",
    scopes: ["read", "write"],
    email,
  };
}

export async function verifyEmail(env: TestDb, email: string): Promise<void> {
  await env.db.update(user).set({ emailVerified: true }).where(eq(user.email, email));
}

export { type DiscordCall, type FakeDiscord, fakeDiscord } from "./chat/discord/fake-discord.ts";
export { type FakeSlack, fakeSlack, type SlackCall } from "./chat/slack/fake-slack.ts";
export { seedReportHistory } from "./report-history.ts";

export const TEST_APP_WEBHOOK_SECRET = "app-webhook-secret";

/**
 * Connects a GitHub repository the way the app does, without calling GitHub: stores a GitHub App
 * (once) and an installation for the project, and inserts the integration.
 */
export async function connectGitHubRepository(
  env: TestDb,
  projectId: ProjectId,
  repo: string,
  options: { installationId?: number; pushNewIssues?: boolean; privateKey?: string } = {},
): Promise<{ integrationId: IntegrationId; installationId: number }> {
  const installationId = options.installationId ?? 7;
  const [existing] = await env.db.select({ id: githubApps.id }).from(githubApps);
  const appRowId =
    existing?.id ??
    (
      await env.db
        .insert(githubApps)
        .values({
          apiUrl: "https://api.github.com",
          webUrl: "https://github.com",
          appId: 1,
          slug: "tail-test",
          name: "Tail (test)",
          htmlUrl: "https://github.com/apps/tail-test",
          clientId: "Iv1.test",
          clientSecretCiphertext: env.secrets.seal("client-secret"),
          privateKeyCiphertext: env.secrets.seal(options.privateKey ?? "not a key"),
          webhookSecretCiphertext: env.secrets.seal(TEST_APP_WEBHOOK_SECRET),
        })
        .returning({ id: githubApps.id })
    )[0]?.id;
  if (!appRowId) throw new Error("Inserting the test GitHub App returned no row.");
  await env.db
    .insert(githubInstallations)
    .values({
      installationId,
      appId: appRowId,
      accountLogin: "acme",
      accountType: "Organization",
      htmlUrl: `https://github.com/organizations/acme/settings/installations/${installationId}`,
    })
    .onConflictDoNothing();
  await env.db
    .insert(githubInstallationProjects)
    .values({ installationId, projectId })
    .onConflictDoNothing();
  const [row] = await env.db
    .insert(integrations)
    .values({
      projectId,
      provider: "github",
      baseUrl: "https://api.github.com",
      repo,
      githubInstallationId: installationId,
      pushNewIssues: options.pushNewIssues ?? false,
    })
    .returning({ id: integrations.id });
  if (!row) throw new Error("Inserting the test integration returned no row.");
  env.github.forget();
  return { integrationId: row.id, installationId };
}

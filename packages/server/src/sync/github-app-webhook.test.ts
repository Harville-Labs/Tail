import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { githubInstallations, integrations } from '../db/schema/index.ts';
import { createGitHubProvider } from '../providers/github.ts';
import { providerRegistry } from '../providers/registry.ts';
import { stubGitHubApp } from '../providers/replay.ts';
import {
  connectGitHubRepository,
  createUser,
  TEST_APP_WEBHOOK_SECRET,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { parseAppDelivery } from './github-app-webhook.ts';
import { createSync } from './index.ts';

function delivery(event: string, payload: unknown, secret = TEST_APP_WEBHOOK_SECRET) {
  const rawBody = JSON.stringify(payload);
  const signature = createHmac('sha256', secret).update(rawBody).digest('hex');
  return {
    headers: new Headers({ 'x-github-event': event, 'x-hub-signature-256': `sha256=${signature}` }),
    rawBody,
  };
}

const issueEvent = (repo: string, installationId = 7) =>
  delivery('issues', {
    action: 'edited',
    issue: { number: 12 },
    installation: { id: installationId },
    repository: { full_name: repo },
  });

describe('GitHub App deliveries', () => {
  test('issue events name their installation and repository', () => {
    expect(parseAppDelivery(issueEvent('acme/App'))).toEqual({
      kind: 'repository',
      installationId: 7,
      repo: 'acme/App',
    });
  });

  test('installation events are told apart from repository events', () => {
    const removed = parseAppDelivery(
      delivery('installation_repositories', {
        action: 'removed',
        installation: { id: 7, account: { login: 'acme', type: 'Organization' } },
        repositories_removed: [{ full_name: 'acme/app' }],
      }),
    );
    expect(removed.kind).toBe('repositories');
    expect(parseAppDelivery(delivery('ping', { zen: 'Keep it simple.' })).kind).toBe('ignored');
  });
});

async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const one = await env.services.projects.create(owner, { key: 'ONE', name: 'One' });
  const two = await env.services.projects.create(owner, { key: 'TWO', name: 'Two' });
  const a = await connectGitHubRepository(env, one.id, 'acme/app');
  const b = await connectGitHubRepository(env, two.id, 'acme/app');
  const other = await connectGitHubRepository(env, one.id, 'acme/other');
  const githubApp = stubGitHubApp({ secret: TEST_APP_WEBHOOK_SECRET });
  const providers = providerRegistry({
    github: createGitHubProvider({ fetch: env.fetch, app: githubApp }),
  });
  const sync = createSync({ ...env, providers, githubApp });
  await env.jobs.boss.deleteAllJobs();
  const row = async (id: string) =>
    (
      await env.db
        .select()
        .from(integrations)
        .where(eq(integrations.id, id as never))
    )[0];
  return { a, b, other, sync, row };
}

const installation = { id: 7, account: { login: 'acme', type: 'Organization' } };

describe.skipIf(!testDatabaseUrl)('the GitHub App webhook', () => {
  const t = useTestDatabase();

  test('a signed issue event queues a pull for every project syncing that repository', async () => {
    const env = t();
    const s = await setup(env);
    expect(await s.sync.receiveAppWebhook({ request: issueEvent('ACME/app') })).toBe('queued');
    const pulls = (await env.jobs.boss.findJobs('sync.pull-issue')).map((job) => job.data);
    expect(pulls.map((p) => (p as { integrationId: string }).integrationId).sort()).toEqual(
      [s.a.integrationId, s.b.integrationId].sort(),
    );
    expect((await s.row(s.a.integrationId))?.lastWebhookAt).not.toBeNull();
    expect((await s.row(s.other.integrationId))?.lastWebhookAt).toBeNull();
  });

  test('a bad signature, another installation, or no app queues nothing', async () => {
    const env = t();
    const s = await setup(env);
    const forged = delivery('issues', JSON.parse(issueEvent('acme/app').rawBody), 'wrong');
    expect(await s.sync.receiveAppWebhook({ request: forged })).toBe('unauthorized');
    expect(await s.sync.receiveAppWebhook({ request: issueEvent('acme/app', 8) })).toBe('ignored');
    const noApp = createSync({ ...env, githubApp: { credentials: () => Promise.reject() } });
    expect(await noApp.receiveAppWebhook({ request: issueEvent('acme/app') })).toBe('not_found');
    expect(await env.jobs.boss.findJobs('sync.pull-issue')).toEqual([]);
  });

  test('uninstalling the app pauses its integrations and says how to resume', async () => {
    const env = t();
    const s = await setup(env);
    const event = delivery('installation', { action: 'deleted', installation });
    expect(await s.sync.receiveAppWebhook({ request: event })).toBe('queued');
    expect(await s.sync.receiveAppWebhook({ request: event })).toBe('queued');
    const row = await s.row(s.a.integrationId);
    expect(row).toMatchObject({ status: 'paused', githubInstallationId: null });
    expect(row?.lastError).toContain('uninstalled from acme');
    expect(await env.db.select().from(githubInstallations)).toEqual([]);
  });

  test('accepting new permissions lets sync try deleting issues again', async () => {
    const env = t();
    const s = await setup(env);
    await env.db
      .update(integrations)
      .set({ unsupportedFields: ['issue.delete', 'estimate'] })
      .where(eq(integrations.githubInstallationId, installation.id));
    const event = delivery('installation', { action: 'new_permissions_accepted', installation });
    expect(await s.sync.receiveAppWebhook({ request: event })).toBe('queued');
    expect((await s.row(s.a.integrationId))?.unsupportedFields).toEqual(['estimate']);
    expect((await s.row(s.other.integrationId))?.unsupportedFields).toEqual(['estimate']);
  });

  test('a suspended installation pauses its integrations', async () => {
    const env = t();
    const s = await setup(env);
    await s.sync.receiveAppWebhook({
      request: delivery('installation', { action: 'suspend', installation }),
    });
    expect(await s.row(s.b.integrationId)).toMatchObject({ status: 'paused' });
    expect((await s.row(s.b.integrationId))?.lastError).toContain('Unsuspend it');
  });

  test('a repository taken from the installation pauses only that repository', async () => {
    const env = t();
    const s = await setup(env);
    await s.sync.receiveAppWebhook({
      request: delivery('installation_repositories', {
        action: 'removed',
        installation,
        repositories_removed: [{ full_name: 'acme/other' }],
      }),
    });
    expect((await s.row(s.other.integrationId))?.status).toBe('paused');
    expect((await s.row(s.other.integrationId))?.lastError).toContain('Manage on GitHub');
    expect((await s.row(s.a.integrationId))?.status).toBe('active');
  });

  test('a paused integration still marks webhooks as arriving but pulls nothing', async () => {
    const env = t();
    const s = await setup(env);
    await env.db
      .update(integrations)
      .set({ status: 'paused' })
      .where(eq(integrations.id, s.other.integrationId));
    expect(await s.sync.receiveAppWebhook({ request: issueEvent('acme/other') })).toBe('ignored');
    expect((await s.row(s.other.integrationId))?.lastWebhookAt).not.toBeNull();
  });
});

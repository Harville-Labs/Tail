import { describe, expect, test } from 'bun:test';
import { chatMessages, notificationChannels } from '../../db/schema/index.ts';
import type { JobPayload } from '../../jobs/index.ts';
import { providerRegistry } from '../../providers/registry.ts';
import { fakeProvider } from '../../sync/fake-provider.ts';
import { createSync } from '../../sync/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../../testing.ts';
import { createNotify } from '../notify.ts';
import { fakeDiscord } from './fake-discord.ts';
import { discordNotifier } from './notifier.ts';

const WEBHOOK_ID = '1234567890123456789';
const WEBHOOK_TOKEN = 'abcDEF_123-ghiJKLmnoPQRstuVWXyz0123456789abcdefghijklmnopqrstuvwx';

async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'SHOP', name: 'Shop' });
  await env.services.notificationChannels.add(owner, project.id, {
    provider: 'discord',
    webhookUrl: `https://discordapp.com/api/webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}`,
    events: ['issue.created_from_intake'],
  });
  const key = await env.services.intakeKeys.create(owner, project.id, {
    name: 'Site',
    allowedOrigins: ['https://shop.example.com'],
  });
  const intake = await env.services.intakeKeys.resolve(key.publicKey);
  if (!intake) throw new Error('The intake key did not resolve.');
  const discord = fakeDiscord();
  const notify = createNotify({
    db: env.db,
    secrets: env.secrets,
    notifiers: { discord: discordNotifier({ apiUrl: discord.apiUrl, fetch: discord.fetch }) },
    origin: 'https://tail.example',
  });
  return { owner, project, intake: intake.actor, discord, notify };
}

async function runNotifyJobs(env: TestDb, notify: ReturnType<typeof createNotify>) {
  const jobs = await env.jobs.boss.findJobs('notify.issue');
  for (const job of jobs) await notify.issue(job.data as JobPayload<'notify.issue'>);
  await env.jobs.boss.deleteAllJobs();
}

describe.skipIf(!testDatabaseUrl)('notify.issue to a Discord webhook', () => {
  const t = useTestDatabase();

  test('stores the webhook URL sealed and lists the channel by webhook id', async () => {
    const env = t();
    const s = await setup(env);
    const [row] = await env.db.select().from(notificationChannels);
    expect(row?.webhookUrlCiphertext).not.toContain(WEBHOOK_TOKEN);
    expect(env.secrets.open(row?.webhookUrlCiphertext ?? '')).toBe(
      `https://discord.com/api/webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}`,
    );
    const [channel] = await env.services.notificationChannels.list(s.owner, s.project.id);
    expect(channel).toMatchObject({ provider: 'discord', externalChannelId: WEBHOOK_ID });
    await expect(
      env.services.notificationChannels.add(s.owner, s.project.id, {
        provider: 'discord',
        webhookUrl: `https://evil.example/api/webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}`,
        events: ['issue.created'],
      }),
    ).rejects.toThrow('must be a Discord webhook URL');
  });

  test('intake feedback posts one message, and the GitHub link edits that same message', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.integrations.create(s.owner, s.project.id, {
      provider: 'github',
      repo: 'acme/shop',
      token: 'test-token',
      pushNewIssues: true,
    });
    const github = fakeProvider();
    const sync = createSync({ ...env, providers: providerRegistry({ github: github.provider }) });
    await env.jobs.boss.deleteAllJobs();

    const issue = await env.services.issues.create(s.intake, s.project.id, {
      title: 'Checkout says @everyone',
      reporterEmail: 'ada@example.com',
    });
    await runNotifyJobs(env, s.notify);
    await sync.pushIssue({ issueId: issue.id });
    await runNotifyJobs(env, s.notify);

    const [post, edit] = s.discord.calls;
    expect(s.discord.calls).toHaveLength(2);
    expect(post?.method).toBe('POST');
    expect(post?.path).toBe(`webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}?wait=true`);
    const [stored] = await env.db.select().from(chatMessages);
    expect(edit?.method).toBe('PATCH');
    expect(edit?.path).toBe(
      `webhooks/${WEBHOOK_ID}/${WEBHOOK_TOKEN}/messages/${stored?.externalMessageId}`,
    );
    expect(edit?.body).toMatchObject({ allowed_mentions: { parse: [] } });
    expect(JSON.stringify(edit?.body)).toContain('GitHub acme/shop#1');
    expect(JSON.stringify(s.discord.calls)).not.toContain('ada@example.com');
  });

  test('a message deleted in Discord is posted again and the stored id replaced', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await env.services.issues.create(s.intake, s.project.id, { title: 'Gone' });
    const payload = { issueId: issue.id, event: 'issue.created_from_intake' as const };
    await s.notify.issue(payload);
    const [first] = await env.db.select().from(chatMessages);
    s.discord.messages.clear();
    await s.notify.issue(payload);

    expect(s.discord.calls.map((c) => c.method)).toEqual(['POST', 'PATCH', 'POST']);
    const rows = await env.db.select().from(chatMessages);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.externalMessageId).not.toBe(first?.externalMessageId);
    expect(s.discord.messages.has(rows[0]?.externalMessageId ?? '')).toBe(true);
  });
});

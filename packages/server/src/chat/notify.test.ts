import { describe, expect, test } from 'bun:test';
import type { NotificationEvent, NotificationMessage } from '@tail/domain';
import { sql } from 'drizzle-orm';
import { chatMessages, leases, notificationChannels } from '../db/schema/index.ts';
import type { JobPayload } from '../jobs/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import { fakeProvider } from '../sync/fake-provider.ts';
import { createSync } from '../sync/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { createNotify, notifyLeaseKey } from './notify.ts';
import type { ChatNotifier } from './types.ts';

function recordingNotifier() {
  const posted = new Map<string, NotificationMessage>();
  const calls: { kind: 'post' | 'update'; id: string; message: NotificationMessage }[] = [];
  let next = 1;
  const notifier: ChatNotifier = {
    async post(_target, message) {
      const id = `m${next++}`;
      posted.set(id, message);
      calls.push({ kind: 'post', id, message });
      return { externalMessageId: id };
    },
    async update(_target, id, message) {
      if (!posted.has(id)) return 'missing';
      posted.set(id, message);
      calls.push({ kind: 'update', id, message });
      return 'updated';
    },
  };
  return { notifier, calls, posted };
}

async function setup(env: TestDb, events: NotificationEvent[]) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'SHOP', name: 'Shop' });
  const workspace = await env.services.chat.install(owner, project.id, {
    provider: 'slack',
    externalId: 'T0ACME',
    name: 'Acme',
    botToken: 'xoxb-test',
  });
  await env.services.notificationChannels.add(owner, project.id, {
    provider: 'slack',
    workspaceId: workspace.id,
    channelId: 'C0FEEDBACK',
    events,
  });
  const key = await env.services.intakeKeys.create(owner, project.id, {
    name: 'Site',
    allowedOrigins: ['https://shop.example.com'],
  });
  const intake = await env.services.intakeKeys.resolve(key.publicKey);
  if (!intake) throw new Error('The intake key did not resolve.');
  const fake = recordingNotifier();
  const notify = createNotify({
    db: env.db,
    secrets: env.secrets,
    notifiers: { slack: fake.notifier },
    origin: 'https://tail.example',
  });
  return { owner, project, intake: intake.actor, fake, notify };
}

/** Runs the queued notify.issue jobs the way the worker would, then clears them. */
async function runNotifyJobs(env: TestDb, notify: ReturnType<typeof createNotify>) {
  const jobs = await env.jobs.boss.findJobs('notify.issue');
  for (const job of jobs) await notify.issue(job.data as JobPayload<'notify.issue'>);
  await env.jobs.boss.deleteAllJobs();
  return jobs.map((job) => job.data);
}

describe.skipIf(!testDatabaseUrl)('notify.issue', () => {
  const t = useTestDatabase();

  test('feedback from the intake form posts one message, edited in place when GitHub sync links it', async () => {
    const env = t();
    const s = await setup(env, ['issue.created_from_intake']);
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
      title: 'Checkout button does nothing',
      body: 'Clicked it twice.',
      reporterEmail: 'ada@example.com',
    });
    expect(await runNotifyJobs(env, s.notify)).toEqual([
      { issueId: issue.id, event: 'issue.created_from_intake' },
    ]);
    expect(s.fake.calls.map((c) => c.kind)).toEqual(['post']);
    const [posted] = s.fake.calls;
    expect(posted?.message).toMatchObject({
      heading: 'New feedback in Shop',
      key: 'SHOP-1',
      url: 'https://tail.example/projects/SHOP/issues/1',
      links: [],
    });
    expect(JSON.stringify(posted?.message)).not.toContain('ada@example.com');

    await sync.pushIssue({ issueId: issue.id });
    expect(await runNotifyJobs(env, s.notify)).toEqual([
      { issueId: issue.id, event: 'issue.synced' },
    ]);
    expect(s.fake.calls.map((c) => [c.kind, c.id])).toEqual([
      ['post', 'm1'],
      ['update', 'm1'],
    ]);
    expect(s.fake.calls[1]?.message.links).toEqual([
      { label: 'GitHub acme/shop#1', url: 'https://github.example/acme/app/issues/1' },
    ]);
  });

  test('replaying the job edits the same message and never posts a second', async () => {
    const env = t();
    const s = await setup(env, ['issue.created_from_intake']);
    const issue = await env.services.issues.create(s.intake, s.project.id, { title: 'Typo' });
    const payload = { issueId: issue.id, event: 'issue.created_from_intake' as const };
    await s.notify.issue(payload);
    await s.notify.issue(payload);
    await s.notify.issue(payload);

    expect(s.fake.calls.map((c) => c.kind)).toEqual(['post', 'update', 'update']);
    expect(await env.db.select().from(chatMessages)).toHaveLength(1);
  });

  test('two concurrent runs post once, and neither holds a transaction during the call', async () => {
    const env = t();
    const s = await setup(env, ['issue.created']);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Race' });
    await env.jobs.boss.deleteAllJobs();
    const openTransactions: number[] = [];
    const { post, update } = s.fake.notifier;
    const slow = <T>(call: () => Promise<T>) =>
      (async () => {
        const [row] = await env.db.execute<{ open: number }>(sql`
          select count(*)::int as open from pg_stat_activity
          where datname = current_database() and state like 'idle in transaction%'
        `);
        openTransactions.push(row?.open ?? -1);
        await Bun.sleep(150);
        return call();
      })();
    const notify = createNotify({
      db: env.db,
      secrets: env.secrets,
      notifiers: {
        slack: {
          post: (target, message) => slow(() => post(target, message)),
          update: (target, id, message) => slow(() => update(target, id, message)),
        },
      },
      origin: 'https://tail.example',
    });
    const payload = { issueId: issue.id, event: 'issue.created' as const };
    await Promise.all([notify.issue(payload), notify.issue(payload)]);

    expect(s.fake.calls.map((c) => c.kind)).toEqual(['post', 'update']);
    expect(openTransactions).toEqual([0, 0]);
    expect(await env.db.select().from(chatMessages)).toHaveLength(1);
    expect(await env.db.select().from(leases)).toEqual([]);
  });

  test('a claim left by a crashed run expires and the next run posts', async () => {
    const env = t();
    const s = await setup(env, ['issue.created']);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Crash' });
    const [channel] = await env.db.select().from(notificationChannels);
    if (!channel) throw new Error('setup added no channel');
    await env.db.insert(leases).values({
      key: notifyLeaseKey(channel.id, issue.id),
      token: crypto.randomUUID(),
      expiresAt: new Date(Date.now() - 1000),
    });
    await s.notify.issue({ issueId: issue.id, event: 'issue.created' });
    expect(s.fake.calls.map((c) => c.kind)).toEqual(['post']);
  });

  test('a status change edits the message without posting to channels that skip it', async () => {
    const env = t();
    const s = await setup(env, ['issue.created']);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Slow page' });
    await runNotifyJobs(env, s.notify);
    await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      status: 'in_progress',
    });
    expect(await runNotifyJobs(env, s.notify)).toEqual([
      { issueId: issue.id, event: 'issue.status_changed' },
    ]);
    expect(s.fake.calls.map((c) => c.kind)).toEqual(['post', 'update']);
    expect(s.fake.calls[1]?.message.fields[0]).toEqual({ label: 'Status', value: 'In progress' });

    const other = await env.services.issues.create(s.intake, s.project.id, { title: 'Feedback' });
    await runNotifyJobs(env, s.notify);
    expect(s.fake.calls.filter((c) => c.message.key === other.key)).toEqual([]);
  });

  test('editing the title or type edits the posted message and never posts a new one', async () => {
    const env = t();
    const s = await setup(env, ['issue.created']);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Slow page' });
    await runNotifyJobs(env, s.notify);
    const retitled = await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      title: 'Slow search page',
    });
    expect(await runNotifyJobs(env, s.notify)).toEqual([{ issueId: issue.id }]);
    await env.services.issues.update(s.owner, issue.id, {
      version: retitled.version,
      type: 'bug',
    });
    expect(await runNotifyJobs(env, s.notify)).toEqual([{ issueId: issue.id }]);
    expect(s.fake.calls.map((c) => [c.kind, c.id, c.message.title])).toEqual([
      ['post', 'm1', 'Slow page'],
      ['update', 'm1', 'Slow search page'],
      ['update', 'm1', 'Slow search page'],
    ]);
    expect(s.fake.calls[2]?.message.fields[1]).toEqual({ label: 'Type', value: 'Bug' });

    const other = await env.services.issues.create(s.intake, s.project.id, { title: 'Feedback' });
    await runNotifyJobs(env, s.notify);
    await env.services.issues.update(s.owner, other.id, {
      version: other.version,
      title: 'Feedback, retitled',
    });
    await runNotifyJobs(env, s.notify);
    expect(s.fake.calls).toHaveLength(3);
  });

  test('a body-only edit queues no chat job, since the message does not show the body', async () => {
    const env = t();
    const s = await setup(env, ['issue.created']);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Typo' });
    await runNotifyJobs(env, s.notify);
    await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      body: 'Now with steps to reproduce.',
    });
    expect(await runNotifyJobs(env, s.notify)).toEqual([]);
  });

  test('a message deleted in chat is posted again and the stored ID replaced', async () => {
    const env = t();
    const s = await setup(env, ['issue.created']);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Gone' });
    const payload = { issueId: issue.id, event: 'issue.created' as const };
    await s.notify.issue(payload);
    s.fake.posted.clear();
    await s.notify.issue(payload);

    expect(s.fake.calls.map((c) => [c.kind, c.id])).toEqual([
      ['post', 'm1'],
      ['post', 'm2'],
    ]);
    const rows = await env.db.select().from(chatMessages);
    expect(rows.map((r) => r.externalMessageId)).toEqual(['m2']);
  });

  test('a job with no event only edits existing messages', async () => {
    const env = t();
    const s = await setup(env, ['issue.created']);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Quiet' });
    await env.jobs.boss.deleteAllJobs();
    await s.notify.issue({ issueId: issue.id });
    expect(s.fake.calls).toEqual([]);
    await s.notify.issue({ issueId: issue.id, event: 'issue.created' });
    await s.notify.issue({ issueId: issue.id });
    expect(s.fake.calls.map((c) => c.kind)).toEqual(['post', 'update']);
  });

  test('a project with no channels queues no notification jobs', async () => {
    const env = t();
    const owner = await createUser(env.db);
    const project = await env.services.projects.create(owner, { key: 'QUIET', name: 'Quiet' });
    await env.services.issues.create(owner, project.id, { title: 'Nobody hears' });
    expect(await env.jobs.boss.findJobs('notify.issue')).toEqual([]);
  });
});

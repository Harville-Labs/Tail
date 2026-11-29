import { describe, expect, test } from 'bun:test';
import type { AlertLevel, ProjectRole, UserActor } from '@tail/domain';
import { eq, sql } from 'drizzle-orm';
import { emailAlerts, leases, user } from '../db/schema/index.ts';
import type { JobName, JobPayload } from '../jobs/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { createEmail } from './email.ts';
import { type RecordingMailer, recordingMailer } from './transport.ts';

const MAIL_ENV = { SMTP_URL: 'smtp://localhost:1025', MAIL_FROM: 'Tail <tail@example.test>' };

type Person = UserActor & { email: string; name: string };

async function person(env: TestDb, name: string, verified = true): Promise<Person> {
  const created = await createUser(env.db, { name, emailVerified: verified });
  return { ...created, name };
}

function harness(env: TestDb, at = new Date('2026-03-10T12:00:00Z'), mailer = recordingMailer()) {
  let now = at;
  const email = createEmail({
    db: env.db,
    jobs: env.jobs,
    secrets: env.secrets,
    mailer,
    config: { origin: 'https://tail.example', secretKey: env.config.secretKey },
    now: () => now,
  });
  const fanOut = (payload: JobPayload<'issue-event.fan-out'>) => env.services.inbox.fanOut(payload);
  async function take<N extends JobName>(name: N): Promise<JobPayload<N>[]> {
    const jobs = await env.jobs.boss.findJobs(name);
    for (const job of jobs) await env.jobs.boss.deleteJob(name, job.id);
    return jobs.map((job) => job.data as JobPayload<N>);
  }
  /** Runs queued email jobs the way the worker would, until none are left. */
  async function drain() {
    for (;;) {
      const events = await take('issue-event.fan-out');
      const deliveries = await take('email.deliver');
      const digests = await take('email.digest');
      if (events.length + deliveries.length + digests.length === 0) return;
      for (const payload of events) await fanOut(payload);
      for (const payload of deliveries) await email.deliver(payload);
      for (const payload of digests) await email.digest(payload);
    }
  }
  return { mailer, email, fanOut, drain, take, setNow: (next: Date) => (now = next) };
}

async function project(env: TestDb, owner: Person, people: [Person, ProjectRole][]) {
  const created = await env.services.projects.create(owner, { key: 'SHOP', name: 'Shop' });
  for (const [member, role] of people) {
    await env.services.memberships.add(owner, created.id, { email: member.email, role });
  }
  return created;
}

async function setLevel(env: TestDb, who: Person, level: AlertLevel, delivery = 'immediate') {
  await env.services.alertSettings.update(who, {
    level,
    delivery: delivery as 'immediate',
    digestHour: 8,
    timeZone: 'Europe/Berlin',
  });
}

describe.skipIf(!testDatabaseUrl)('email alerts', () => {
  const t = useTestDatabase({ env: MAIL_ENV });

  test('a comment emails exactly the people its rules pick, at their level, never the author', async () => {
    const env = t();
    const owner = await person(env, 'Olive Owner');
    const assignee = await person(env, 'Asa Assignee');
    const commenter = await person(env, 'Cy Commenter');
    const watcher = await person(env, 'Wren Watcher');
    const mentioned = await person(env, 'Mae Mentioned');
    const quiet = await person(env, 'Quinn Quiet');
    const muted = await person(env, 'Mo Muted');
    const unverified = await person(env, 'Una Unverified', false);
    const bystander = await person(env, 'Bea Bystander');
    const shop = await project(env, owner, [
      [assignee, 'member'],
      [commenter, 'member'],
      [watcher, 'viewer'],
      [mentioned, 'member'],
      [quiet, 'member'],
      [muted, 'member'],
      [unverified, 'member'],
      [bystander, 'member'],
    ]);
    await setLevel(env, watcher, 'all');
    await env.services.alertSettings.setProject(watcher, shop.id, { watching: true });
    expect(await env.services.alertSettings.projectWatching(watcher, shop.id)).toBe(true);
    expect(await env.services.alertSettings.projectWatching(owner, shop.id)).toBe(false);
    await setLevel(env, mentioned, 'mentions');
    await setLevel(env, quiet, 'off');
    const issue = await env.services.issues.create(owner, shop.id, {
      title: 'Checkout fails',
      assigneeId: assignee.userId,
    });
    await env.services.comments.create(muted, issue.id, { body: 'Seen it too' });
    await env.services.alertSettings.setIssueWatch(muted, issue.id, false);
    await env.services.comments.create(quiet, issue.id, { body: 'Me too' });
    const h = harness(env);
    await h.drain();
    h.mailer.sent.length = 0;

    await env.services.comments.create(commenter, issue.id, {
      body: 'Fixed in the next build. @MaeMentioned can you confirm?',
    });
    await h.drain();

    const to = h.mailer.sent.map((m) => m.to).sort();
    expect(to).toEqual([owner.email, assignee.email, watcher.email, mentioned.email].sort());
    const reasons = await env.db
      .select({ email: user.email, reason: emailAlerts.reason })
      .from(emailAlerts)
      .innerJoin(user, eq(user.id, emailAlerts.userId))
      .where(eq(emailAlerts.digest, false));
    const last = new Map(reasons.map((r) => [r.email, r.reason]));
    expect(last.get(mentioned.email)).toBe('mentioned');
    expect(last.get(watcher.email)).toBe('watching');
    expect(last.get(owner.email)).toBe('participating');

    const mail = h.mailer.sent.find((m) => m.to === owner.email);
    expect(mail?.subject).toBe('[Shop] SHOP-1 Checkout fails');
    expect(mail?.text).toContain('Cy Commenter commented on SHOP-1');
    expect(mail?.text).toContain('Fixed in the next build.');
    expect(mail?.text).toContain('https://tail.example/settings/notifications');
    expect(mail?.html).toContain('Cy Commenter commented on SHOP-1');
    expect(mail?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(mail?.headers?.['List-Unsubscribe']).toMatch(
      /^<https:\/\/tail\.example\/email\/unsubscribe\?token=.+>$/,
    );
    expect(mail?.html).not.toMatch(/<img/i);
  });

  test('feedback from the intake form alerts project watchers without the reporter email', async () => {
    const env = t();
    const owner = await person(env, 'Olive Owner');
    const shop = await project(env, owner, []);
    await setLevel(env, owner, 'all');
    await env.services.alertSettings.setProject(owner, shop.id, { watching: true });
    const key = await env.services.intakeKeys.create(owner, shop.id, {
      name: 'Site',
      allowedOrigins: ['https://shop.example.com'],
    });
    const intake = await env.services.intakeKeys.resolve(key.publicKey);
    if (!intake) throw new Error('The intake key did not resolve.');
    const h = harness(env);

    await env.services.issues.create(intake.actor, shop.id, {
      title: 'The cart forgets items',
      body: 'Added two, saw one.',
      reporterEmail: 'secret.reporter@customer.test',
    });
    await h.drain();

    expect(h.mailer.sent.map((m) => m.to)).toEqual([owner.email]);
    const [mail] = h.mailer.sent;
    expect(mail?.text).toContain('Someone using the feedback form opened SHOP-1');
    expect(JSON.stringify(mail)).not.toContain('secret.reporter');
  });

  test('rerunning the fan-out and delivery jobs sends each email once', async () => {
    const env = t();
    const owner = await person(env, 'Olive Owner');
    const member = await person(env, 'Max Member');
    const shop = await project(env, owner, [[member, 'member']]);
    const issue = await env.services.issues.create(owner, shop.id, { title: 'Slow search' });
    const h = harness(env);
    await h.drain();

    await env.services.comments.create(member, issue.id, { body: 'Reproduced.' });
    const [event] = await h.take('issue-event.fan-out');
    if (!event) throw new Error('No issue-event.fan-out job was queued.');
    await h.fanOut(event);
    await h.fanOut(event);
    const deliveries = await h.take('email.deliver');
    expect(deliveries).toHaveLength(1);
    const [delivery] = deliveries;
    if (!delivery) throw new Error('No delivery job.');
    await h.email.deliver(delivery);
    await h.email.deliver(delivery);
    expect(h.mailer.sent.map((m) => m.to)).toEqual([owner.email]);
  });

  test('two concurrent deliveries send once, and neither holds a transaction during the send', async () => {
    const env = t();
    const owner = await person(env, 'Olive Owner');
    const member = await person(env, 'Max Member');
    const shop = await project(env, owner, [[member, 'member']]);
    const issue = await env.services.issues.create(owner, shop.id, { title: 'Slow search' });
    await harness(env).drain();

    const openTransactions: number[] = [];
    const recorded = recordingMailer();
    const slow: RecordingMailer = {
      sent: recorded.sent,
      async send(message) {
        const [row] = await env.db.execute<{ open: number }>(sql`
          select count(*)::int as open from pg_stat_activity
          where datname = current_database() and state like 'idle in transaction%'
        `);
        openTransactions.push(row?.open ?? -1);
        await Bun.sleep(150);
        await recorded.send(message);
      },
    };
    const h = harness(env, undefined, slow);
    await env.services.comments.create(member, issue.id, { body: 'Reproduced.' });
    for (const event of await h.take('issue-event.fan-out')) await h.fanOut(event);
    const [delivery] = await h.take('email.deliver');
    if (!delivery) throw new Error('No delivery job.');
    await Promise.all([h.email.deliver(delivery), h.email.deliver(delivery)]);

    expect(slow.sent.map((m) => m.to)).toEqual([owner.email]);
    expect(openTransactions).toEqual([0]);
    expect(await env.db.select().from(leases)).toEqual([]);
  });

  test('a digest user gets one digest a day at their hour with everything since the last one', async () => {
    const env = t();
    const owner = await person(env, 'Olive Owner');
    const member = await person(env, 'Max Member');
    const shop = await project(env, owner, [[member, 'member']]);
    await setLevel(env, owner, 'participating', 'digest');
    const issue = await env.services.issues.create(owner, shop.id, { title: 'Slow search' });
    await env.services.comments.create(member, issue.id, { body: 'First look.' });
    await env.services.issues.update(member, issue.id, { version: issue.version, status: 'done' });
    const h = harness(env, new Date('2026-03-10T06:00:00Z'));
    await h.drain();
    expect(h.mailer.sent).toEqual([]);

    await h.email.digestTick();
    expect(await h.take('email.digest')).toEqual([]);

    h.setNow(new Date('2026-03-10T07:15:00Z'));
    await h.email.digestTick();
    await h.email.digestTick();
    const digests = await h.take('email.digest');
    expect(digests).toContainEqual({ userId: owner.userId, date: '2026-03-10' });
    for (const digest of [...digests, ...digests]) await h.email.digest(digest);

    expect(h.mailer.sent).toHaveLength(1);
    const [mail] = h.mailer.sent;
    expect(mail?.subject).toBe('Tail digest: 2 updates');
    expect(mail?.text).toContain('Max Member commented on SHOP-1');
    expect(mail?.text).toContain('Max Member changed the status from Triage to Done on SHOP-1');
    expect(mail?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');

    await h.email.digestTick();
    expect(await h.take('email.digest')).toEqual([]);
  });

  test('the one-click unsubscribe token turns every alert off', async () => {
    const env = t();
    const owner = await person(env, 'Olive Owner');
    const member = await person(env, 'Max Member');
    const shop = await project(env, owner, [[member, 'member']]);
    const issue = await env.services.issues.create(owner, shop.id, { title: 'Slow search' });
    const h = harness(env);
    await env.services.comments.create(member, issue.id, { body: 'One' });
    await h.drain();
    const link = h.mailer.sent[0]?.headers?.['List-Unsubscribe'] ?? '';
    const token = new URL(link.slice(1, -1)).searchParams.get('token') ?? '';

    expect(await env.services.alertSettings.unsubscribe(`${token}x`)).toBe(false);
    expect(await env.services.alertSettings.unsubscribe(token)).toBe(true);
    expect((await env.services.alertSettings.get(owner)).level).toBe('off');
    await env.services.comments.create(member, issue.id, { body: 'Two' });
    await h.drain();
    expect(h.mailer.sent).toHaveLength(1);
  });

  test('adding an email with no account sends an invite that joins whoever opens it', async () => {
    const env = t();
    const owner = await person(env, 'Olive Owner');
    const shop = await project(env, owner, []);
    const result = await env.services.invites.addOrInvite(owner, shop.id, {
      email: 'New.Person@example.test',
      role: 'member',
    });
    expect(result.kind).toBe('invited');
    const [send] = await harness(env).take('email.send');
    if (!send) throw new Error('No invite email was queued.');
    const opened = JSON.parse(env.secrets.open(send.sealed));
    expect(opened.to).toBe('new.person@example.test');
    expect(opened.subject).toBe("You're invited to Shop on Tail");
    const token = /\/invite\/(\S+)/.exec(opened.text)?.[1] ?? '';
    expect(await env.services.invites.preview(token)).toEqual({
      projectName: 'Shop',
      email: 'new.person@example.test',
      role: 'member',
    });

    const joiner = await person(env, 'Nia New');
    expect(await env.services.invites.accept(joiner, token)).toEqual({ projectKey: 'SHOP' });
    const members = await env.services.memberships.list(owner, shop.id);
    expect(members.map((m) => [m.name, m.role])).toContainEqual(['Nia New', 'member']);
    expect(await env.services.invites.preview(token)).toBeNull();
  });
});

describe.skipIf(!testDatabaseUrl)('email alerts with SMTP off', () => {
  const t = useTestDatabase();

  test('the fan-out records no email alerts and adding an unknown email still asks for an account', async () => {
    const env = t();
    const owner = await person(env, 'Olive Owner');
    const member = await person(env, 'Max Member');
    const shop = await project(env, owner, [[member, 'member']]);
    const issue = await env.services.issues.create(owner, shop.id, { title: 'Slow search' });
    await env.services.comments.create(member, issue.id, { body: 'Note' });
    for (const job of await env.jobs.boss.findJobs('issue-event.fan-out')) {
      await env.services.inbox.fanOut(job.data as JobPayload<'issue-event.fan-out'>);
    }
    expect(await env.db.select().from(emailAlerts)).toEqual([]);
    expect(await env.jobs.boss.findJobs('email.deliver')).toEqual([]);
    expect(await env.services.inbox.unreadCount(owner)).toBe(1);
    await expect(
      env.services.invites.addOrInvite(owner, shop.id, { email: 'x@example.test', role: 'member' }),
    ).rejects.toThrow('No one has signed up with x@example.test');
  });
});

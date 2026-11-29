import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { externalLinks, integrations } from '../db/schema/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from './errors.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const reporter = await createUser(db, { name: 'Reporter' });
  const viewer = await createUser(db, { name: 'Viewer' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, { email: reporter.email, role: 'reporter' });
  await services.memberships.add(owner, project.id, { email: viewer.email, role: 'viewer' });
  return { owner, reporter, viewer, project };
}

async function pushJobs({ jobs }: TestDb) {
  return jobs.boss.findJobs('sync.push-issue');
}

describe.skipIf(!testDatabaseUrl)('issues', () => {
  const t = useTestDatabase();

  test('issues are numbered per project and found by key', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const first = await env.services.issues.create(owner, project.id, { title: 'First' });
    const second = await env.services.issues.create(owner, project.id, { title: 'Second' });
    expect([first.key, second.key]).toEqual(['TAIL-1', 'TAIL-2']);
    expect(first.status.name).toBe('Triage');
    expect(first.source).toBe('web');
    expect(first.reporter?.name).toBe('Owner');
    expect((await env.services.issues.getByKey(owner, 'tail-2')).id).toBe(second.id);
    await expect(env.services.issues.getByKey(owner, 'TAIL-3')).rejects.toThrow(NotFoundError);
  });

  test('a viewer cannot create; a reporter can create but not triage', async () => {
    const env = t();
    const { reporter, viewer, project } = await setup(env);
    await expect(env.services.issues.create(viewer, project.id, { title: 'x' })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(
      env.services.issues.create(reporter, project.id, { title: 'x', status: 'Todo' }),
    ).rejects.toThrow(ForbiddenError);
    const issue = await env.services.issues.create(reporter, project.id, { title: 'Mine' });
    expect(issue.status.name).toBe('Triage');
  });

  test('a reporter may edit the title of their own issue only', async () => {
    const env = t();
    const { owner, reporter, project } = await setup(env);
    const mine = await env.services.issues.create(reporter, project.id, { title: 'Mine' });
    const theirs = await env.services.issues.create(owner, project.id, { title: 'Theirs' });
    const edited = await env.services.issues.update(reporter, mine.id, {
      version: mine.version,
      title: 'Mine, edited',
    });
    expect(edited.title).toBe('Mine, edited');
    expect(edited.version).toBe(mine.version + 1);
    await expect(
      env.services.issues.update(reporter, theirs.id, { version: theirs.version, title: 'No' }),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      env.services.issues.update(reporter, mine.id, { version: edited.version, status: 'Done' }),
    ).rejects.toThrow(ForbiddenError);
  });

  test('a stale version is rejected and nothing changes', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const issue = await env.services.issues.create(owner, project.id, { title: 'Race' });
    await env.services.issues.update(owner, issue.id, { version: issue.version, title: 'A' });
    await expect(
      env.services.issues.update(owner, issue.id, { version: issue.version, title: 'B' }),
    ).rejects.toThrow(ConflictError);
    expect((await env.services.issues.get(owner, issue.id)).title).toBe('A');
  });

  test('closing sets closedAt, reopening clears it, and both are recorded as events', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const issue = await env.services.issues.create(owner, project.id, { title: 'Close me' });
    const closed = await env.services.issues.update(owner, issue.id, {
      version: issue.version,
      status: 'Done',
    });
    expect(closed.closedAt).toBeInstanceOf(Date);
    const reopened = await env.services.issues.update(owner, issue.id, {
      version: closed.version,
      status: 'Todo',
    });
    expect(reopened.closedAt).toBeNull();
    const events = await env.services.events.list(owner, issue.id);
    expect(events.map((e) => e.kind)).toEqual(['issue.created', 'issue.updated', 'issue.updated']);
    expect(events[1]?.payload).toMatchObject({
      changes: {
        status: { from: { name: 'Triage', category: 'triage' }, to: { name: 'Done' } },
      },
    });
  });

  test('labels and assignee are set by triagers and must belong to the project', async () => {
    const env = t();
    const { owner, reporter, viewer, project } = await setup(env);
    const bug = await env.services.labels.create(owner, project.id, { name: 'bug' });
    const issue = await env.services.issues.create(owner, project.id, {
      title: 'Labelled',
      labelIds: [bug.id],
      assigneeId: reporter.userId,
    });
    expect(issue.labels.map((l) => l.name)).toEqual(['bug']);
    expect(issue.assignee?.name).toBe('Reporter');
    const outsider = await createUser(env.db);
    await expect(
      env.services.issues.update(owner, issue.id, {
        version: issue.version,
        assigneeId: outsider.userId,
      }),
    ).rejects.toThrow(InvalidInputError);
    const other = await env.services.projects.create(owner, { key: 'OTHER', name: 'Other' });
    const foreign = await env.services.labels.create(owner, other.id, { name: 'bug' });
    await expect(
      env.services.issues.update(owner, issue.id, {
        version: issue.version,
        labelIds: [foreign.id],
      }),
    ).rejects.toThrow(InvalidInputError);
    await expect(env.services.issues.get(viewer, issue.id)).resolves.toMatchObject({
      reporterEmail: null,
    });
  });

  test('list filters by status, state, label, assignee, and text, and pages by number', async () => {
    const env = t();
    const { owner, reporter, project } = await setup(env);
    const bug = await env.services.labels.create(owner, project.id, { name: 'bug' });
    const s = env.services.issues;
    await s.create(owner, project.id, { title: 'Login crash', status: 'Todo', labelIds: [bug.id] });
    await s.create(owner, project.id, { title: 'Dark mode', status: 'Done' });
    await s.create(owner, project.id, { title: '100% CPU', assigneeId: reporter.userId });
    const titles = async (input: Parameters<typeof s.list>[2]) =>
      (await s.list(owner, project.id, input)).issues.map((i) => i.title);
    expect(await titles({})).toEqual(['100% CPU', 'Dark mode', 'Login crash']);
    expect(await titles({ status: ['todo'] })).toEqual(['Login crash']);
    expect(await titles({ state: 'closed' })).toEqual(['Dark mode']);
    expect(await titles({ state: 'open' })).toEqual(['100% CPU', 'Login crash']);
    expect(await titles({ label: 'bug' })).toEqual(['Login crash']);
    expect(await titles({ assigneeId: reporter.userId })).toEqual(['100% CPU']);
    expect(await titles({ assigneeId: null })).toEqual(['Dark mode', 'Login crash']);
    expect(await titles({ q: 'crash' })).toEqual(['Login crash']);
    expect(await titles({ q: '%' })).toEqual(['100% CPU']);
    const page1 = await s.list(owner, project.id, { limit: 2 });
    expect(page1.issues.map((i) => i.number)).toEqual([3, 2]);
    expect(page1.nextCursor).toBe(2);
    const page2 = await s.list(owner, project.id, { limit: 2, cursor: 2 });
    expect(page2.issues.map((i) => i.number)).toEqual([1]);
    expect(page2.nextCursor).toBeNull();
  });

  test('countByStatus counts every match per status, ignoring the page', async () => {
    const env = t();
    const { owner, viewer, project } = await setup(env);
    const s = env.services.issues;
    await s.create(owner, project.id, { title: 'Crash on login', status: 'Todo' });
    await s.create(owner, project.id, { title: 'Crash on save', status: 'Todo' });
    await s.create(owner, project.id, { title: 'Crash on exit', status: 'Done' });
    await s.create(owner, project.id, { title: 'Dark mode', status: 'Todo' });
    const statuses = await env.services.statuses.list(viewer, project.id);
    const byName = (counts: Record<string, number>) =>
      Object.fromEntries(statuses.map((st) => [st.name, counts[st.id]]));
    const counts = byName(
      await s.countByStatus(viewer, project.id, { q: 'crash', limit: 1, cursor: 2 }),
    );
    expect(counts).toMatchObject({ Todo: 2, Done: 1, Backlog: 0 });
    const open = byName(await s.countByStatus(viewer, project.id, { state: 'open' }));
    expect(open).toMatchObject({ Done: 0, Todo: 3 });
  });

  test('only an owner may delete an issue', async () => {
    const env = t();
    const { owner, reporter, project } = await setup(env);
    const issue = await env.services.issues.create(reporter, project.id, { title: 'Gone' });
    await expect(env.services.issues.remove(reporter, issue.id)).rejects.toThrow(ForbiddenError);
    await env.services.issues.remove(owner, issue.id);
    await expect(env.services.issues.get(owner, issue.id)).rejects.toThrow(NotFoundError);
  });

  test('an intake actor files into triage with the key defaults and the reporter email', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const feedback = await env.services.labels.create(owner, project.id, { name: 'feedback' });
    const key = await env.services.intakeKeys.create(owner, project.id, {
      name: 'Website',
      allowedOrigins: ['https://example.com/contact'],
      defaultLabelIds: [feedback.id],
    });
    expect(key.allowedOrigins).toEqual(['https://example.com']);
    const resolved = await env.services.intakeKeys.resolve(key.publicKey);
    if (!resolved) throw new Error('The intake key did not resolve.');
    const issue = await env.services.issues.create(resolved.actor, project.id, {
      title: 'Love it',
      reporterEmail: 'fan@example.test',
    });
    expect(issue).toMatchObject({ status: { name: 'Triage' }, type: 'feedback', source: 'intake' });
    expect(issue.labels.map((l) => l.name)).toEqual(['feedback']);
    expect((await env.services.issues.get(owner, issue.id)).reporterEmail).toBe('fan@example.test');
    await expect(
      env.services.issues.create(owner, project.id, { title: 'x', reporterEmail: 'a@b.test' }),
    ).rejects.toThrow(InvalidInputError);
    const other = await env.services.projects.create(owner, { key: 'OTHER', name: 'Other' });
    await expect(
      env.services.issues.create(resolved.actor, other.id, { title: 'Wrong project' }),
    ).rejects.toThrow(NotFoundError);
  });

  test('a synced-field change on a linked issue enqueues a push in the same transaction', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const issue = await env.services.issues.create(owner, project.id, { title: 'Linked' });
    expect(await pushJobs(env)).toEqual([]);
    const [integration] = await env.db
      .insert(integrations)
      .values({
        projectId: project.id,
        provider: 'gitlab',
        baseUrl: 'https://api.github.com',
        repo: 'acme/app',
        tokenCiphertext: 'x',
        webhookSecretCiphertext: 'x',
      })
      .returning();
    if (!integration) throw new Error('Inserting the integration returned no row.');
    await env.db.insert(externalLinks).values({
      integrationId: integration.id,
      kind: 'issue',
      issueId: issue.id,
      externalId: '1',
      externalUrl: 'https://github.com/acme/app/issues/1',
    });
    const v2 = await env.services.issues.update(owner, issue.id, {
      version: issue.version,
      priority: 'high',
    });
    expect(await pushJobs(env)).toEqual([]);
    await env.services.issues.update(owner, issue.id, { version: v2.version, title: 'Renamed' });
    const jobs = await pushJobs(env);
    expect(jobs.map((j) => j.data)).toEqual([{ issueId: issue.id }]);

    await env.db
      .update(integrations)
      .set({ pushNewIssues: true })
      .where(eq(integrations.id, integration.id));
    const fresh = await env.services.issues.create(owner, project.id, { title: 'New' });
    expect((await pushJobs(env)).map((j) => j.data)).toContainEqual({ issueId: fresh.id });
  });
});

import { describe, expect, test } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { externalLinks } from '../db/schema/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import { stubGitHubApp } from '../providers/replay.ts';
import { ProviderError } from '../providers/types.ts';
import {
  connectGitHubRepository,
  createUser,
  TEST_APP_WEBHOOK_SECRET,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { fakeProvider } from './fake-provider.ts';
import { createSync } from './index.ts';

async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/app');
  const integration = await env.services.integrations.get(owner, integrationId);
  const webhookSecret = TEST_APP_WEBHOOK_SECRET;
  const fake = fakeProvider();
  const sync = createSync({
    ...env,
    providers: providerRegistry({ github: fake.provider }),
    githubApp: stubGitHubApp({ secret: webhookSecret }),
  });
  const remote = fake.open({ title: 'Crash on save' });
  await sync.pullIssue({ integrationId: integration.id, externalId: remote.externalId });
  const [link] = await env.db
    .select()
    .from(externalLinks)
    .where(eq(externalLinks.externalId, remote.externalId));
  if (!link?.issueId) throw new Error('The issue was not imported.');
  const issueId = link.issueId;
  await env.jobs.boss.deleteAllJobs();
  const link_ = (number: number) =>
    sync.linkPullRequest({ integrationId: integration.id, externalId: String(number) });
  const issue = () => env.services.issues.get(owner, issueId);
  const setStatus = async (status: 'Todo' | 'In progress' | 'Canceled') => {
    await env.services.issues.update(owner, issueId, { version: (await issue()).version, status });
    await env.jobs.boss.deleteAllJobs();
  };
  const pullRequestLinks = () =>
    env.db
      .select()
      .from(externalLinks)
      .where(
        and(
          eq(externalLinks.kind, 'pull_request'),
          eq(externalLinks.integrationId, integration.id),
        ),
      );
  const notifications = async () =>
    (await env.jobs.boss.findJobs('notify.issue')).map((job) => job.data);
  const reasons = async () =>
    (await env.services.events.list(owner, issueId))
      .filter((e) => e.payload.reason)
      .map((e) => [e.payload.changes, e.payload.reason]);
  return {
    owner,
    integration,
    webhookSecret,
    fake,
    sync,
    remote,
    issueId,
    link: link_,
    issue,
    setStatus,
    pullRequestLinks,
    notifications,
    reasons,
  };
}

const closes = (remote: { number: number }) => `Fixes #${remote.number}`;

describe.skipIf(!testDatabaseUrl)('pull request links', () => {
  const t = useTestDatabase();

  test('an opened pull request that closes the issue moves it to in review and links it', async () => {
    const env = t();
    const s = await setup(env);
    await s.setStatus('In progress');
    s.fake.pullRequest(100, { title: 'Fix the crash', body: closes(s.remote) });

    await s.link(100);

    expect((await s.issue()).status.name).toBe('In review');
    const links = await env.services.externalLinks.listForIssue(s.owner, s.issueId);
    expect(links.find((l) => l.kind === 'pull_request')).toEqual({
      provider: 'github',
      kind: 'pull_request',
      state: 'open',
      repo: 'acme/app',
      externalNumber: 100,
      externalUrl: 'https://github.example/acme/app/pull/100',
      title: 'Fix the crash',
      closesIssue: true,
      externalAssignees: [],
    });
    expect(await s.reasons()).toMatchObject([
      [
        { status: { from: { name: 'In progress' }, to: { name: 'In review' } } },
        {
          pullRequest: {
            number: 100,
            url: 'https://github.example/acme/app/pull/100',
            state: 'open',
          },
        },
      ],
    ]);
    expect(await s.notifications()).toContainEqual({ issueId: s.issueId });
  });

  test('a merged pull request that closes the issue moves it to done, and the issue-closed sync after it agrees', async () => {
    const env = t();
    const s = await setup(env);
    s.fake.pullRequest(100, { body: closes(s.remote) });
    await s.link(100);
    s.fake.pullRequest(100, { state: 'merged' });
    await s.link(100);
    expect((await s.issue()).status.name).toBe('Done');

    await s.sync.pushIssue({ issueId: s.issueId });
    s.fake.edit(s.remote.externalId, { state: 'closed' }, new Date(Date.now() + 1000));
    const writes = s.fake.writes.length;
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: s.remote.externalId });

    const after = await s.issue();
    expect(after.status.name).toBe('Done');
    expect(s.fake.writes).toHaveLength(writes);
    const [link] = await s.pullRequestLinks();
    expect(link).toMatchObject({ pullRequestState: 'merged', closesIssue: true });
  });

  test('when the issue-closed sync arrives before the merge, the merge only updates the link', async () => {
    const env = t();
    const s = await setup(env);
    s.fake.pullRequest(100, { body: closes(s.remote) });
    await s.link(100);
    s.fake.edit(s.remote.externalId, { state: 'closed' }, new Date(Date.now() + 1000));
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: s.remote.externalId });
    const closed = await s.issue();
    expect(closed.status.name).toBe('Done');

    s.fake.pullRequest(100, { state: 'merged' });
    await s.link(100);

    expect((await s.issue()).version).toBe(closed.version);
    const [link] = await s.pullRequestLinks();
    expect(link?.pullRequestState).toBe('merged');
  });

  test('a Tail key links the pull request without closing the issue', async () => {
    const env = t();
    const s = await setup(env);
    const { key } = await s.issue();
    s.fake.pullRequest(100, {
      title: 'Faster saves',
      sourceBranch: `feat/${key.toLowerCase()}-save`,
    });
    await s.link(100);
    expect((await s.issue()).status.name).toBe('In review');

    s.fake.pullRequest(100, { state: 'merged' });
    await s.link(100);

    expect((await s.issue()).status.name).toBe('In review');
    const [link] = await s.pullRequestLinks();
    expect(link).toMatchObject({ pullRequestState: 'merged', closesIssue: false });
  });

  test('a draft moves nothing until it is ready for review', async () => {
    const env = t();
    const s = await setup(env);
    s.fake.pullRequest(100, { state: 'draft', body: closes(s.remote) });
    await s.link(100);
    expect((await s.issue()).status.name).toBe('Triage');
    expect(await s.pullRequestLinks()).toHaveLength(1);

    s.fake.pullRequest(100, { state: 'open' });
    await s.link(100);
    expect((await s.issue()).status.name).toBe('In review');
  });

  test('a pull request closed without merging changes nothing but its state', async () => {
    const env = t();
    const s = await setup(env);
    await s.setStatus('In progress');
    s.fake.pullRequest(100, { state: 'draft', body: closes(s.remote) });
    await s.link(100);
    s.fake.pullRequest(100, { state: 'closed' });
    await s.link(100);

    expect((await s.issue()).status.name).toBe('In progress');
    const [link] = await s.pullRequestLinks();
    expect(link?.pullRequestState).toBe('closed');
  });

  test('a closed issue is never reopened or moved by a pull request', async () => {
    const env = t();
    const s = await setup(env);
    await s.setStatus('Canceled');
    s.fake.pullRequest(100, { body: closes(s.remote) });
    await s.link(100);
    s.fake.pullRequest(100, { state: 'merged' });
    await s.link(100);
    expect((await s.issue()).status.name).toBe('Canceled');
  });

  test('replaying a pull request converges, and a status set by hand stays put', async () => {
    const env = t();
    const s = await setup(env);
    s.fake.pullRequest(100, { body: closes(s.remote) });
    await s.link(100);
    await s.link(100);
    expect(await s.pullRequestLinks()).toHaveLength(1);
    expect(await s.notifications()).toHaveLength(1);
    expect(await s.reasons()).toHaveLength(1);

    await s.setStatus('In progress');
    s.fake.pullRequest(100, { updatedAt: new Date(Date.now() + 1000) });
    await s.link(100);
    await s.sync.poll({ integrationId: s.integration.id });
    expect((await s.issue()).status.name).toBe('In progress');
    expect(await s.notifications()).toEqual([]);
  });

  test('a pull request that stops referring to the issue is unlinked', async () => {
    const env = t();
    const s = await setup(env);
    s.fake.pullRequest(100, { body: closes(s.remote) });
    await s.link(100);
    s.fake.pullRequest(100, { body: 'Unrelated after all' });
    await s.link(100);
    expect(await s.pullRequestLinks()).toEqual([]);
  });

  test('an issue linked only to a pull request is not pushed to the provider', async () => {
    const env = t();
    const s = await setup(env);
    const local = await env.services.issues.create(s.owner, (await s.issue()).projectId, {
      title: 'Only in Tail',
    });
    s.fake.pullRequest(100, { title: `${local.key}: tidy up` });
    await s.link(100);
    await env.jobs.boss.deleteAllJobs();
    const current = await env.services.issues.get(s.owner, local.id);
    await env.services.issues.update(s.owner, local.id, {
      version: current.version,
      title: 'Edited',
    });
    await env.services.comments.create(s.owner, local.id, { body: 'A note' });
    expect(await env.jobs.boss.findJobs('sync.push-issue')).toEqual([]);
  });

  test('a pull request webhook queues a link job', async () => {
    const env = t();
    const s = await setup(env);
    const outcome = await s.sync.receiveAppWebhook({
      request: {
        headers: new Headers({ 'x-signature': s.webhookSecret, 'x-github-event': 'pull_request' }),
        rawBody: JSON.stringify({
          pull_request: '100',
          installation: { id: 7 },
          repository: { full_name: 'acme/app' },
        }),
      },
    });
    expect(outcome).toBe('queued');
    const jobs = await env.jobs.boss.findJobs('sync.link-pull-request');
    expect(jobs.map((job) => job.data)).toEqual([
      { integrationId: s.integration.id, externalId: '100' },
    ]);
  });

  test('a poll links recently updated pull requests', async () => {
    const env = t();
    const s = await setup(env);
    s.fake.pullRequest(100, { body: closes(s.remote) });
    s.fake.pullRequest(101, {
      body: closes(s.remote),
      updatedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    });
    await s.sync.poll({ integrationId: s.integration.id });
    const links = await s.pullRequestLinks();
    expect(links.map((l) => l.externalId)).toEqual(['100']);
    expect((await s.issue()).status.name).toBe('In review');
  });

  test('a token that may not read pull requests keeps issue sync running and says why', async () => {
    const env = t();
    const s = await setup(env);
    s.fake.forbidPullRequests(new ProviderError('forbidden', 'No pull request access.'));
    s.fake.edit(s.remote.externalId, { title: 'Renamed' });
    await s.sync.poll({ integrationId: s.integration.id });
    expect((await s.issue()).title).toBe('Renamed');
    const view = await env.services.integrations.get(s.owner, s.integration.id);
    expect(view).toMatchObject({ status: 'active', lastError: 'No pull request access.' });
    expect(view.lastPolledAt).not.toBeNull();
  });
});

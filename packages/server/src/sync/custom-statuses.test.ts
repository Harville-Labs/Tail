import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { externalLinks } from '../db/schema/index.ts';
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
import { fakeProvider } from './fake-provider.ts';
import { createSync } from './index.ts';

/**
 * A project whose workflow differs from the defaults: Todo is renamed Ready, Done is renamed
 * Shipped, and QA is the first review status, so it is the review default.
 */
async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const statuses = env.services.statuses;
  const named = async (name: string) => {
    const found = (await statuses.list(owner, project.id)).find((s) => s.name === name);
    if (!found) throw new Error(`No status ${name}.`);
    return found;
  };
  await statuses.update(owner, (await named('Todo')).id, { name: 'Ready' });
  await statuses.update(owner, (await named('Done')).id, { name: 'Shipped' });
  const qa = await statuses.create(owner, project.id, { name: 'QA', category: 'review' });
  await statuses.reorder(owner, qa.id, { index: 0 });
  await statuses.create(owner, project.id, { name: 'Released', category: 'completed' });

  const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/app');
  const integration = await env.services.integrations.get(owner, integrationId);
  const fake = fakeProvider();
  const sync = createSync({
    ...env,
    providers: providerRegistry({ github: fake.provider }),
    githubApp: stubGitHubApp({ secret: TEST_APP_WEBHOOK_SECRET }),
  });
  const remote = fake.open({ title: 'Crash on save' });
  await sync.pullIssue({ integrationId: integration.id, externalId: remote.externalId });
  const [link] = await env.db
    .select()
    .from(externalLinks)
    .where(eq(externalLinks.externalId, remote.externalId));
  if (!link?.issueId) throw new Error('The issue was not imported.');
  const issueId = link.issueId;
  const issue = () => env.services.issues.get(owner, issueId);
  const setStatus = async (status: string) => {
    await env.services.issues.update(owner, issueId, { version: (await issue()).version, status });
  };
  const pull = () =>
    sync.pullIssue({ integrationId: integration.id, externalId: remote.externalId });
  const remoteState = (state: 'open' | 'closed', ms: number) =>
    fake.edit(remote.externalId, { state }, new Date(Date.now() + ms));
  const pr = async (number: number, state: 'open' | 'merged') => {
    fake.pullRequest(number, { body: `Fixes #${remote.number}`, state });
    await sync.linkPullRequest({ integrationId: integration.id, externalId: String(number) });
  };
  return { fake, sync, remote, issueId, issue, setStatus, pull, remoteState, pr };
}

describe.skipIf(!testDatabaseUrl)('sync with custom statuses', () => {
  const t = useTestDatabase();

  test('closing on the provider moves an open issue to the renamed completed default', async () => {
    const env = t();
    const s = await setup(env);
    expect((await s.issue()).status.name).toBe('Triage');
    s.remoteState('closed', 1000);
    await s.pull();
    const closed = await s.issue();
    expect(closed.status).toMatchObject({ name: 'Shipped', category: 'completed' });
    expect(closed.closedAt).toBeInstanceOf(Date);
  });

  test('reopening on the provider moves a closed issue to the renamed unstarted default', async () => {
    const env = t();
    const s = await setup(env);
    await s.setStatus('Released');
    await s.sync.pushIssue({ issueId: s.issueId });
    expect(s.fake.issues.get(s.remote.externalId)?.fields.state).toBe('closed');
    s.remoteState('open', 1000);
    await s.pull();
    const reopened = await s.issue();
    expect(reopened.status.name).toBe('Ready');
    expect(reopened.closedAt).toBeNull();
  });

  test('an issue whose status already matches the provider stays put', async () => {
    const env = t();
    const s = await setup(env);
    await s.setStatus('Released');
    await s.sync.pushIssue({ issueId: s.issueId });
    s.remoteState('closed', 1000);
    await s.pull();
    expect((await s.issue()).status.name).toBe('Released');
    await s.setStatus('QA');
    await s.sync.pushIssue({ issueId: s.issueId });
    s.remoteState('open', 2000);
    await s.pull();
    expect((await s.issue()).status.name).toBe('QA');
  });

  test('a ready pull request moves the issue to the extra review default, a merge to Shipped', async () => {
    const env = t();
    const s = await setup(env);
    await s.setStatus('Ready');
    await s.pr(100, 'open');
    expect((await s.issue()).status.name).toBe('QA');
    await s.pr(100, 'merged');
    expect((await s.issue()).status.name).toBe('Shipped');
  });

  test('a pull request never moves an issue back from a later category', async () => {
    const env = t();
    const s = await setup(env);
    await s.setStatus('In review');
    await s.pr(100, 'open');
    expect((await s.issue()).status.name).toBe('In review');
  });
});

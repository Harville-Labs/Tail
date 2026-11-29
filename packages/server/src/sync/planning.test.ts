import { describe, expect, test } from 'bun:test';
import type { IssueId, OptionalSyncedField } from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import { externalLinks, integrations, milestoneLinks } from '../db/schema/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { type FakeProvider, fakeProvider, fakeRepositories } from './fake-provider.ts';
import { createSync } from './index.ts';

/** GitHub issues carry a close reason but no due date or estimate. */
const GITHUB: readonly OptionalSyncedField[] = ['closeReason'];
/** GitLab Premium issues carry a due date and weight but no close reason. */
const GITLAB: readonly OptionalSyncedField[] = ['dueDate', 'estimate'];

const later = (ms: number) => new Date(Date.now() + ms);

async function setup(
  env: TestDb,
  options: { carries: readonly OptionalSyncedField[]; ignores?: OptionalSyncedField[] },
) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/app');
  const fake = fakeProvider({ carries: options.carries, ignores: options.ignores ?? [] });
  const sync = createSync({ ...env, providers: providerRegistry({ github: fake.provider }) });
  const remote = fake.open({ title: 'Crash on save' });
  await sync.pullIssue({ integrationId, externalId: remote.externalId });
  const [link] = await env.db
    .select()
    .from(externalLinks)
    .where(eq(externalLinks.externalId, remote.externalId));
  if (!link?.issueId) throw new Error('The issue was not imported.');
  const issueId = link.issueId;
  const issue = () => env.services.issues.get(owner, issueId);
  const update = async (input: Record<string, unknown>) =>
    env.services.issues.update(owner, issueId, { version: (await issue()).version, ...input });
  const push = () => sync.pushIssue({ issueId });
  const pull = () => sync.pullIssue({ integrationId, externalId: remote.externalId });
  const remoteIssue = () => {
    const found = fake.issues.get(remote.externalId);
    if (!found) throw new Error('The provider issue is gone.');
    return found;
  };
  const edit = (patch: Parameters<FakeProvider['edit']>[1], ms = 60_000) =>
    fake.edit(remote.externalId, patch, later(ms));
  return {
    owner,
    project,
    integrationId,
    fake,
    sync,
    issueId,
    issue,
    update,
    push,
    pull,
    remoteIssue,
    edit,
  };
}

describe.skipIf(!testDatabaseUrl)('sync of planning fields', () => {
  const t = useTestDatabase();

  test('a Tail milestone an issue uses is created on the provider with its due date', async () => {
    const env = t();
    const s = await setup(env, { carries: GITHUB });
    const v1 = await env.services.milestones.create(s.owner, s.project.id, {
      title: 'v1.0',
      description: 'First release',
      dueDate: '2026-12-15',
    });
    await s.update({ milestone: 'v1.0' });
    await s.push();

    const [created, ...more] = s.fake.milestones.values();
    expect(more).toEqual([]);
    expect(created?.fields).toEqual({
      title: 'v1.0',
      description: 'First release',
      dueDate: '2026-12-15',
      state: 'open',
    });
    expect(s.remoteIssue().fields.milestone).toBe('v1.0');
    expect(s.remoteIssue().milestoneId).toBe(created?.externalId ?? 'missing');
    const [link] = await env.db
      .select()
      .from(milestoneLinks)
      .where(eq(milestoneLinks.milestoneId, v1.id));
    expect(link?.externalId).toBe(created?.externalId ?? 'missing');

    await s.push();
    expect(s.fake.writes.filter((w) => w.kind === 'createMilestone')).toHaveLength(1);
  });

  test('a provider milestone an issue uses is created in Tail, and an existing title is linked', async () => {
    const env = t();
    const s = await setup(env, { carries: GITHUB });
    const remoteV2 = s.fake.milestone({ title: 'v2.0', dueDate: '2027-01-31' });
    s.edit({ milestone: 'v2.0' });
    await s.pull();

    const [v2] = await env.services.milestones.list(s.owner, s.project.id);
    expect(v2).toMatchObject({ title: 'v2.0', dueDate: '2027-01-31', state: 'open' });
    expect((await s.issue()).milestone?.title).toBe('v2.0');
    const [link] = await env.db.select().from(milestoneLinks);
    expect(link).toMatchObject({ milestoneId: v2?.id, externalId: remoteV2.externalId });
    expect(s.fake.writes.filter((w) => w.kind === 'createMilestone')).toEqual([]);
  });

  test("a milestone's due date edited in Tail is pushed, and one edited on the provider is pulled", async () => {
    const env = t();
    const s = await setup(env, { carries: GITHUB });
    const v1 = await env.services.milestones.create(s.owner, s.project.id, {
      title: 'v1.0',
      dueDate: '2026-12-15',
    });
    await s.update({ milestone: v1.id });
    await s.push();
    const [copy] = s.fake.milestones.values();
    if (!copy) throw new Error('No milestone on the provider.');

    await env.services.milestones.update(s.owner, v1.id, { dueDate: '2026-12-20' });
    await s.sync.pushMilestone({ milestoneId: v1.id });
    expect(s.fake.milestones.get(copy.externalId)?.fields.dueDate).toBe('2026-12-20');

    s.fake.editMilestone(
      copy.externalId,
      { dueDate: '2027-01-05', state: 'closed' },
      later(60_000),
    );
    await s.sync.poll({ integrationId: s.integrationId });
    expect(await env.services.milestones.get(s.owner, v1.id)).toMatchObject({
      dueDate: '2027-01-05',
      state: 'closed',
    });
    const writes = s.fake.writes.length;
    await s.sync.poll({ integrationId: s.integrationId });
    expect(s.fake.writes.length).toBe(writes);
  });

  test('a milestone renamed on the provider renames the Tail milestone instead of making another', async () => {
    const env = t();
    const s = await setup(env, { carries: GITHUB });
    await env.services.milestones.create(s.owner, s.project.id, { title: 'v1' });
    await s.update({ milestone: 'v1' });
    await s.push();
    const [copy] = s.fake.milestones.values();
    if (!copy) throw new Error('No milestone on the provider.');
    s.fake.editMilestone(copy.externalId, { title: 'v1.0' }, later(30_000));
    s.edit({ milestone: 'v1.0' });
    await s.pull();

    const milestones = await env.services.milestones.list(s.owner, s.project.id);
    expect(milestones.map((m) => m.title)).toEqual(['v1.0']);
    expect((await s.issue()).milestone?.title).toBe('v1.0');
  });

  test('a GitHub due date and estimate stay in Tail: never sent, never cleared', async () => {
    const env = t();
    const s = await setup(env, { carries: GITHUB });
    await s.update({ dueDate: '2026-12-01', estimate: 5 });
    await s.push();
    expect(s.remoteIssue().fields).not.toHaveProperty('dueDate');
    expect(s.fake.writes.filter((w) => w.kind === 'updateIssue')).toEqual([]);

    s.edit({ title: 'Crash on save, again' });
    await s.pull();
    expect(await s.issue()).toMatchObject({
      title: 'Crash on save, again',
      dueDate: '2026-12-01',
      estimate: 5,
    });
  });

  test('a GitLab due date and weight sync both ways', async () => {
    const env = t();
    const s = await setup(env, { carries: GITLAB });
    await s.update({ dueDate: '2026-12-01', estimate: 3 });
    await s.push();
    expect(s.remoteIssue().fields).toMatchObject({ dueDate: '2026-12-01', estimate: 3 });

    s.edit({ dueDate: '2026-12-24', estimate: 8 });
    await s.pull();
    expect(await s.issue()).toMatchObject({ dueDate: '2026-12-24', estimate: 8 });

    s.edit({ dueDate: null, estimate: null }, 120_000);
    await s.pull();
    expect(await s.issue()).toMatchObject({ dueDate: null, estimate: null });
  });

  test('a GitLab without weight keeps the estimate in Tail and syncs the due date', async () => {
    const env = t();
    const s = await setup(env, { carries: ['dueDate'] });
    await s.update({ dueDate: '2026-12-01', estimate: 3 });
    await s.push();
    expect(s.remoteIssue().fields).toMatchObject({ dueDate: '2026-12-01' });
    expect(s.remoteIssue().fields).not.toHaveProperty('estimate');
    s.edit({ title: 'Renamed on GitLab' });
    await s.pull();
    expect((await s.issue()).estimate).toBe(3);
  });

  test('a weight GitLab ignores is remembered, and sync stops sending it without an error', async () => {
    const env = t();
    const s = await setup(env, { carries: GITLAB, ignores: ['estimate'] });
    await s.update({ estimate: 3 });
    await s.push();
    const [row] = await env.db
      .select({ unsupported: integrations.unsupportedFields, lastError: integrations.lastError })
      .from(integrations)
      .where(eq(integrations.id, s.integrationId));
    expect(row).toEqual({ unsupported: ['estimate'], lastError: null });
    expect((await s.issue()).estimate).toBe(3);

    const writes = s.fake.writes.length;
    await s.update({ estimate: 5 });
    await s.push();
    expect(s.fake.writes.length).toBe(writes);
    s.edit({ estimate: 1 });
    await s.pull();
    expect((await s.issue()).estimate).toBe(5);
  });

  test('closed as not planned on GitHub moves the issue to the canceled default', async () => {
    const env = t();
    const s = await setup(env, { carries: GITHUB });
    s.edit({ state: 'closed', closeReason: 'not_planned' });
    await s.pull();
    expect((await s.issue()).status).toMatchObject({ name: 'Canceled', category: 'canceled' });

    s.edit({ state: 'open', closeReason: null }, 120_000);
    await s.pull();
    expect((await s.issue()).status.category).toBe('unstarted');

    s.edit({ state: 'closed', closeReason: 'completed' }, 180_000);
    await s.pull();
    expect((await s.issue()).status).toMatchObject({ name: 'Done', category: 'completed' });
  });

  test('canceling in Tail closes the GitHub issue as not planned', async () => {
    const env = t();
    const s = await setup(env, { carries: GITHUB });
    await s.update({ status: 'Canceled' });
    await s.push();
    expect(s.remoteIssue().fields).toMatchObject({ state: 'closed', closeReason: 'not_planned' });
    expect(s.remoteIssue().stateReason).toBe('not_planned');

    await s.update({ status: 'Done' });
    await s.push();
    expect(s.remoteIssue().fields).toMatchObject({ state: 'closed', closeReason: 'completed' });
  });

  test('a GitLab close still moves the issue to the completed default', async () => {
    const env = t();
    const s = await setup(env, { carries: GITLAB });
    await s.update({ status: 'Canceled' });
    await s.push();
    expect(s.remoteIssue().fields.state).toBe('closed');
    s.edit({ title: 'Edited on GitLab' });
    await s.pull();
    expect((await s.issue()).status.name).toBe('Canceled');

    s.edit({ state: 'open' }, 120_000);
    await s.pull();
    s.edit({ state: 'closed' }, 180_000);
    await s.pull();
    expect((await s.issue()).status.name).toBe('Done');
  });
});

describe.skipIf(!testDatabaseUrl)('milestones across several repositories', () => {
  const t = useTestDatabase();

  test('each repository gets its own copy, linked to the one Tail milestone', async () => {
    const env = t();
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    const a = await connectGitHubRepository(env, project.id, 'acme/a', { pushNewIssues: true });
    const b = await connectGitHubRepository(env, project.id, 'acme/b', { pushNewIssues: true });
    const fakeA = fakeProvider({ repo: 'acme/a', carries: GITHUB });
    const fakeB = fakeProvider({ repo: 'acme/b', carries: GITHUB });
    const github = fakeRepositories({ 'acme/a': fakeA, 'acme/b': fakeB });
    const sync = createSync({ ...env, providers: providerRegistry({ github }) });
    const v1 = await env.services.milestones.create(owner, project.id, {
      title: 'v1.0',
      dueDate: '2026-12-15',
    });
    const issue = await env.services.issues.create(owner, project.id, {
      title: 'Ship it',
      milestone: 'v1.0',
    });
    for (let round = 0; round < 3; round += 1)
      await sync.pushIssue({ issueId: issue.id as IssueId });

    for (const fake of [fakeA, fakeB]) {
      expect([...fake.milestones.values()].map((m) => m.fields.title)).toEqual(['v1.0']);
      expect([...fake.issues.values()][0]?.fields.milestone).toBe('v1.0');
    }
    const links = await env.db
      .select()
      .from(milestoneLinks)
      .where(and(eq(milestoneLinks.milestoneId, v1.id)));
    expect(links.map((l) => l.integrationId).sort()).toEqual(
      [a.integrationId, b.integrationId].sort(),
    );

    await env.services.milestones.update(owner, v1.id, { description: 'Ships in December' });
    await sync.pushMilestone({ milestoneId: v1.id });
    for (const fake of [fakeA, fakeB]) {
      expect([...fake.milestones.values()][0]?.fields.description).toBe('Ships in December');
    }
  });
});

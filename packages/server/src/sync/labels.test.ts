import { describe, expect, test } from 'bun:test';
import type { IntegrationId } from '@tail/domain';
import { eq } from 'drizzle-orm';
import { externalLinks, labelLinks } from '../db/schema/index.ts';
import { providerRegistry } from '../providers/registry.ts';
import { ProviderError } from '../providers/types.ts';
import { ConflictError, InvalidInputError } from '../services/errors.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { drainSyncJobs } from './drain-jobs.ts';
import { type FakeProvider, fakeProvider, fakeRepositories } from './fake-provider.ts';
import { createSync } from './index.ts';

async function setup(env: TestDb, repos: readonly string[] = ['acme/a']) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const ids: Record<string, IntegrationId> = {};
  const fakes: Record<string, FakeProvider> = {};
  for (const repo of repos) {
    ids[repo] = (await connectGitHubRepository(env, project.id, repo)).integrationId;
    fakes[repo] = fakeProvider({ repo });
  }
  const sync = createSync({
    ...env,
    providers: providerRegistry({ github: fakeRepositories(fakes) }),
  });
  await env.jobs.boss.deleteAllJobs();
  const id = (repo: string) => ids[repo] as IntegrationId;
  const fake = (repo = repos[0] as string) => fakes[repo] as FakeProvider;
  return {
    owner,
    project,
    sync,
    id,
    fake,
    drain: () => drainSyncJobs(env, sync),
    labelEvent: (repo = repos[0] as string) => sync.labels({ integrationId: id(repo) }),
    tailLabels: () => env.services.labels.list(owner, project.id),
    remoteLabels: (repo?: string) =>
      [...fake(repo).labels.values()].map((label) => ({
        externalId: label.externalId,
        ...label.fields,
      })),
    /** Imports an issue opened on the provider and returns its Tail copy. */
    async imported(fields: { title: string; labels: string[] }, repo = repos[0] as string) {
      const remote = fake(repo).open(fields);
      await sync.pullIssue({ integrationId: id(repo), externalId: remote.externalId });
      const [link] = await env.db
        .select()
        .from(externalLinks)
        .where(eq(externalLinks.externalId, remote.externalId));
      if (!link?.issueId) throw new Error('The issue was not imported.');
      const issueId = link.issueId;
      return {
        remote,
        issue: () => env.services.issues.get(owner, issueId),
        pull: () => sync.pullIssue({ integrationId: id(repo), externalId: remote.externalId }),
        push: () => sync.pushIssue({ issueId }),
        remoteIssue: () => fake(repo).issues.get(remote.externalId),
      };
    },
  };
}

const writesOf = (fake: FakeProvider, kind: string) => fake.writes.filter((w) => w.kind === kind);

describe.skipIf(!testDatabaseUrl)('label sync', () => {
  const t = useTestDatabase();

  test('a label made in Tail is created on the provider, then its edits and deletion follow', async () => {
    const env = t();
    const s = await setup(env);
    const bug = await env.services.labels.create(s.owner, s.project.id, {
      name: 'bug',
      color: '#D73A4A',
      description: 'Something is broken',
    });
    await s.drain();
    const [created] = s.remoteLabels();
    expect(s.remoteLabels()).toEqual([
      {
        externalId: created?.externalId ?? '',
        name: 'bug',
        color: '#d73a4a',
        description: 'Something is broken',
      },
    ]);

    await env.services.labels.update(s.owner, s.project.id, bug.id, { name: 'defect' });
    await s.drain();
    await env.services.labels.update(s.owner, s.project.id, bug.id, { color: '#00ff00' });
    await s.drain();
    await env.services.labels.update(s.owner, s.project.id, bug.id, { description: 'A defect' });
    await s.drain();
    expect(s.remoteLabels()).toEqual([
      {
        externalId: created?.externalId ?? '',
        name: 'defect',
        color: '#00ff00',
        description: 'A defect',
      },
    ]);

    await env.services.labels.remove(s.owner, s.project.id, bug.id);
    await s.drain();
    expect(s.remoteLabels()).toEqual([]);
    expect(await env.db.select().from(labelLinks)).toEqual([]);
  });

  test('a label made on the provider is created in Tail, then its edits and deletion follow', async () => {
    const env = t();
    const s = await setup(env);
    const ui = s.fake().label({ name: 'ui', color: '#5319e7', description: 'Front end' });
    await s.labelEvent();
    const [made] = await s.tailLabels();
    expect(await s.tailLabels()).toEqual([
      { id: made?.id as never, name: 'ui', color: '#5319e7', description: 'Front end' },
    ]);

    s.fake().editLabel(ui.externalId, { name: 'frontend' });
    await s.labelEvent();
    s.fake().editLabel(ui.externalId, { color: '#0e8a16' });
    await s.labelEvent();
    s.fake().editLabel(ui.externalId, { description: 'The web app' });
    await s.labelEvent();
    expect(await s.tailLabels()).toEqual([
      { id: made?.id as never, name: 'frontend', color: '#0e8a16', description: 'The web app' },
    ]);
    expect(writesOf(s.fake(), 'updateLabel')).toEqual([]);

    s.fake().removeLabel(ui.externalId);
    await s.labelEvent();
    expect(await s.tailLabels()).toEqual([]);
    const audit = await env.services.syncAudit.list(s.owner, s.id('acme/a'));
    expect(audit).toMatchObject([{ kind: 'label.deleted', subject: 'frontend' }]);
    await s.drain();
    expect(writesOf(s.fake(), 'deleteLabel')).toEqual([]);
  });

  test('a label first found on both sides by name takes the provider’s color', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.labels.create(s.owner, s.project.id, { name: 'bug' });
    s.fake().label({ name: 'Bug', color: '#d73a4a' });
    await s.labelEvent();

    expect(await s.tailLabels()).toMatchObject([{ name: 'Bug', color: '#d73a4a' }]);
    expect(s.remoteLabels()).toMatchObject([{ name: 'Bug', color: '#d73a4a' }]);
    expect(writesOf(s.fake(), 'createLabel')).toEqual([]);
  });

  test('a label renamed on the provider stays one label on its issue, even when the issue syncs first', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await s.imported({ title: 'Crash', labels: ['bug'] });
    await s.labelEvent();
    const [before] = await s.tailLabels();
    const [remote] = s.remoteLabels();

    s.fake().editLabel(remote?.externalId ?? '', { name: 'defect' });
    await issue.pull();
    await s.labelEvent();

    expect((await s.tailLabels()).map((l) => [l.id, l.name])).toEqual([
      [before?.id as string, 'defect'],
    ]);
    expect((await issue.issue()).labels.map((l) => l.name)).toEqual(['defect']);
    expect(s.remoteLabels().map((l) => l.name)).toEqual(['defect']);
    expect(s.fake().writes).toEqual([]);
  });

  test('a label renamed in Tail stays one label on the provider’s issue, even when the issue syncs first', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await s.imported({ title: 'Crash', labels: ['bug'] });
    await s.labelEvent();
    const [bug] = await s.tailLabels();
    const [remote] = s.remoteLabels();

    await env.services.labels.update(s.owner, s.project.id, bug?.id as never, { name: 'defect' });
    await issue.push();
    await s.drain();

    expect(s.remoteLabels().map((l) => [l.externalId, l.name])).toEqual([
      [remote?.externalId as string, 'defect'],
    ]);
    expect(issue.remoteIssue()?.fields.labels).toEqual(['defect']);
    expect((await s.tailLabels()).map((l) => l.name)).toEqual(['defect']);
  });

  test('two repositories link one Tail label, and a deletion on one deletes the other copy', async () => {
    const env = t();
    const s = await setup(env, ['acme/a', 'acme/b']);
    const bug = await env.services.labels.create(s.owner, s.project.id, { name: 'bug' });
    await s.drain();
    expect(s.remoteLabels('acme/a').map((l) => l.name)).toEqual(['bug']);
    expect(s.remoteLabels('acme/b').map((l) => l.name)).toEqual(['bug']);
    const links = await env.db.select().from(labelLinks);
    expect(links.map((link) => link.labelId)).toEqual([bug.id, bug.id]);

    const [onA] = s.remoteLabels('acme/a');
    s.fake('acme/a').editLabel(onA?.externalId ?? '', { color: '#0e8a16' });
    await s.labelEvent('acme/a');
    await s.drain();
    expect(s.remoteLabels('acme/b').map((l) => l.color)).toEqual(['#0e8a16']);
    expect(writesOf(s.fake('acme/a'), 'updateLabel')).toEqual([]);

    s.fake('acme/a').removeLabel(onA?.externalId ?? '');
    await s.labelEvent('acme/a');
    await s.drain();
    expect(await s.tailLabels()).toEqual([]);
    expect(s.remoteLabels('acme/b')).toEqual([]);
    expect(writesOf(s.fake('acme/a'), 'deleteLabel')).toEqual([]);
  });

  test('a rename the provider failed to take is sent again, not undone in Tail', async () => {
    const env = t();
    const s = await setup(env);
    const bug = await env.services.labels.create(s.owner, s.project.id, { name: 'bug' });
    await s.drain();
    await env.services.labels.update(s.owner, s.project.id, bug.id, { name: 'defect' });

    const provider = s.fake().provider;
    const updateLabel = provider.updateLabel;
    provider.updateLabel = async () => {
      throw new ProviderError('unavailable', 'GitHub returned HTTP 502.');
    };
    await expect(s.drain()).rejects.toThrow('502');
    provider.updateLabel = updateLabel;
    await s.labelEvent();

    expect((await s.tailLabels()).map((l) => l.name)).toEqual(['defect']);
    expect(s.remoteLabels().map((l) => l.name)).toEqual(['defect']);
  });

  test('a listing that fails deletes nothing', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.labels.create(s.owner, s.project.id, { name: 'bug' });
    await s.drain();

    s.fake().fail(new ProviderError('unavailable', 'GitHub returned HTTP 502.'));
    await expect(s.labelEvent()).rejects.toThrow('502');
    s.fake().fail(new ProviderError('auth', 'GitHub refused the Tail GitHub App.'));
    await s.labelEvent();

    expect((await s.tailLabels()).map((l) => l.name)).toEqual(['bug']);
    expect(await env.db.select().from(labelLinks)).toHaveLength(1);
    expect(await env.services.syncAudit.list(s.owner, s.id('acme/a'))).toEqual([]);
  });

  test('a description longer than GitHub allows is refused', async () => {
    const env = t();
    const s = await setup(env);
    const create = env.services.labels.create(s.owner, s.project.id, {
      name: 'bug',
      description: 'x'.repeat(101),
    });
    await expect(create).rejects.toBeInstanceOf(InvalidInputError);
  });

  test('deleting a provider label twice deletes it once', async () => {
    const env = t();
    const s = await setup(env);
    const bug = await env.services.labels.create(s.owner, s.project.id, { name: 'bug' });
    await s.drain();
    const [link] = await env.db.select().from(labelLinks);
    await env.services.labels.remove(s.owner, s.project.id, bug.id);
    const payload = {
      integrationId: s.id('acme/a'),
      externalId: link?.externalId ?? '',
      name: 'bug',
    };

    await s.sync.deleteLabel(payload);
    await s.sync.deleteLabel(payload);

    expect(s.remoteLabels()).toEqual([]);
    expect(writesOf(s.fake(), 'deleteLabel')).toHaveLength(1);
  });

  test('a read-only provider label is not deleted in Tail by a person, and sync never writes it', async () => {
    const env = t();
    const s = await setup(env);
    const group = s.fake().label({ name: 'ops', color: '#00aa00', readOnly: true });
    await s.labelEvent();
    const [copy] = await s.tailLabels();
    if (!copy) throw new Error('The group label was not imported.');

    const refused = env.services.labels.remove(s.owner, s.project.id, copy.id);
    await expect(refused).rejects.toBeInstanceOf(ConflictError);
    await expect(refused).rejects.toThrow('only the group that owns it can delete it');
    expect(await s.tailLabels()).toHaveLength(1);
    expect(await env.jobs.boss.findJobs('sync.delete-label')).toEqual([]);

    s.fake().removeLabel(group.externalId);
    await s.labelEvent();
    await s.drain();
    expect(await s.tailLabels()).toEqual([]);
    expect(await env.jobs.boss.findJobs('sync.delete-label')).toEqual([]);
    expect(writesOf(s.fake(), 'deleteLabel')).toEqual([]);
  });
});

import { describe, expect, test } from 'bun:test';
import type { IntegrationId } from '@tail/domain';
import { providerRegistry } from '../providers/registry.ts';
import { ProviderError } from '../providers/types.ts';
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

/** A Tail issue in each repository with one comment from Tail and one from the provider. */
async function setup(env: TestDb, repos: readonly string[] = ['acme/a']) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const fakes: Record<string, FakeProvider> = {};
  const ids: Record<string, IntegrationId> = {};
  for (const repo of repos) {
    const connected = await connectGitHubRepository(env, project.id, repo, { pushNewIssues: true });
    ids[repo] = connected.integrationId;
    fakes[repo] = fakeProvider({ repo });
  }
  const sync = createSync({
    ...env,
    providers: providerRegistry({ github: fakeRepositories(fakes) }),
  });
  const drain = () => drainSyncJobs(env, sync);
  const fake = (repo = repos[0] as string) => fakes[repo] as FakeProvider;
  const id = (repo = repos[0] as string) => ids[repo] as IntegrationId;
  const issue = await env.services.issues.create(owner, project.id, { title: 'Crash on start' });
  const mine = await env.services.comments.create(owner, issue.id, { body: 'From Tail' });
  await drain();
  const remoteIssue = (repo?: string) => [...fake(repo).issues.values()][0]?.externalId ?? '';
  const theirs = fake().comment(remoteIssue(), 'From GitHub', 'octocat');
  const pull = (repo?: string) =>
    sync.pullIssue({ integrationId: id(repo), externalId: remoteIssue(repo) });
  await pull();
  await drain();
  const remoteComments = (repo?: string) =>
    (fake(repo).comments.get(remoteIssue(repo)) ?? []).map((c) => c.body);
  const localComments = async () =>
    (await env.services.comments.list(owner, issue.id)).map((c) => c.body);
  const remoteOf = (repo: string | undefined, body: string) => {
    const found = fake(repo)
      .comments.get(remoteIssue(repo))
      ?.find((c) => c.body === body);
    if (!found) throw new Error(`No remote comment "${body}".`);
    return found;
  };
  const localOf = async (body: string) => {
    const found = (await env.services.comments.list(owner, issue.id)).find((c) => c.body === body);
    if (!found) throw new Error(`No Tail comment "${body}".`);
    return found;
  };
  return {
    owner,
    sync,
    drain,
    fake,
    id,
    issue,
    mine,
    theirs,
    pull,
    remoteComments,
    localComments,
    remoteOf,
    localOf,
  };
}

describe.skipIf(!testDatabaseUrl)('comment edits and deletes', () => {
  const t = useTestDatabase();

  test('a comment edited on the provider is edited in Tail', async () => {
    const env = t();
    const s = await setup(env);
    s.fake().editComment(s.theirs.externalId, 'From GitHub, edited');

    await s.pull();

    expect(await s.localComments()).toEqual(['From Tail', 'From GitHub, edited']);
  });

  test('a comment edited in Tail is edited on the provider, and pulling it back changes nothing', async () => {
    const env = t();
    const s = await setup(env);

    await env.services.comments.update(s.owner, s.mine.id, { body: 'From Tail, edited' });
    await s.drain();
    await s.pull();
    await s.drain();

    expect(s.remoteComments()).toEqual(['From Tail, edited', 'From GitHub']);
    expect(await s.localComments()).toEqual(['From Tail, edited', 'From GitHub']);
    expect(s.fake().writes.filter((w) => w.kind === 'updateComment')).toHaveLength(1);
  });

  test('when both sides edit a comment, the later edit wins on both', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.comments.update(s.owner, s.mine.id, { body: 'Tail says' });
    await env.jobs.boss.deleteAllJobs();
    s.fake().editComment(s.remoteOf(undefined, 'From Tail').externalId, 'GitHub says later');

    await s.pull();

    expect(await s.localComments()).toEqual(['GitHub says later', 'From GitHub']);
    expect(s.remoteComments()).toEqual(['GitHub says later', 'From GitHub']);
  });

  test('a comment deleted on the provider is deleted in Tail and in the other repository', async () => {
    const env = t();
    const s = await setup(env, ['acme/a', 'acme/b']);
    await s.sync.poll({ integrationId: s.id('acme/b') });
    expect(s.remoteComments('acme/b')).toEqual(['From Tail', 'From GitHub']);

    s.fake('acme/a').removeComment(s.theirs.externalId);
    await s.pull('acme/a');
    await s.drain();

    expect(await s.localComments()).toEqual(['From Tail']);
    expect(s.remoteComments('acme/b')).toEqual(['From Tail']);
    expect(s.fake('acme/a').writes.filter((w) => w.kind === 'deleteComment')).toEqual([]);
  });

  test('a comment deleted in Tail is deleted on the provider', async () => {
    const env = t();
    const s = await setup(env);

    await env.services.comments.remove(s.owner, (await s.localOf('From GitHub')).id);
    await s.pull();
    expect(await s.localComments()).toEqual(['From Tail']);
    await s.drain();
    await s.pull();

    expect(s.remoteComments()).toEqual(['From Tail']);
    expect(await s.localComments()).toEqual(['From Tail']);
  });

  test('a comment the provider refuses to delete stays there, unlinked, and never comes back', async () => {
    const env = t();
    const s = await setup(env);
    s.fake().refuseDeletes();
    const theirs = s.remoteOf(undefined, 'From GitHub');

    await env.services.comments.remove(s.owner, (await s.localOf('From GitHub')).id);
    await s.drain();
    await s.sync.deleteComment({
      integrationId: s.id(),
      issueExternalId: theirs.issueExternalId,
      externalId: theirs.externalId,
      externalUrl: theirs.url,
      subject: 'Comment on TAIL-1 Crash on start',
    });
    await s.pull();
    s.fake().editComment(theirs.externalId, 'Edited on GitHub after the delete');
    await s.pull();

    expect(s.remoteComments()).toEqual(['From Tail', 'Edited on GitHub after the delete']);
    expect(await s.localComments()).toEqual(['From Tail']);
    expect(await env.services.syncAudit.list(s.owner, s.id())).toMatchObject([
      {
        kind: 'comment.delete_refused',
        subject: 'Comment on TAIL-1 Crash on start',
        externalUrl: theirs.url,
      },
    ]);
  });

  test('a comment listing that fails deletes nothing', async () => {
    const env = t();
    const s = await setup(env);
    s.fake().removeComment(s.theirs.externalId);
    s.fake().fail(new ProviderError('unavailable', 'GitHub returned HTTP 502.'));

    await expect(s.pull()).rejects.toThrow('502');

    expect(await s.localComments()).toEqual(['From Tail', 'From GitHub']);
  });

  test('the poll pushes a comment edit whose push was lost', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.comments.update(s.owner, s.mine.id, {
      body: 'Edited while the push was lost',
    });
    await env.jobs.boss.deleteAllJobs();

    await s.sync.poll({ integrationId: s.id() });

    expect(s.remoteComments()).toEqual(['Edited while the push was lost', 'From GitHub']);
  });
});

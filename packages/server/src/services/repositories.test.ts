import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { issueSyncTargets } from '../db/schema/index.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { ForbiddenError, InvalidInputError } from './errors.ts';

async function setup(env: TestDb) {
  const { db, services } = env;
  const owner = await createUser(db, { name: 'Owner' });
  const reporter = await createUser(db, { name: 'Reporter' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, { email: reporter.email, role: 'reporter' });
  const connect = async (provider: 'github' | 'gitlab', repo: string, pushNewIssues: boolean) => {
    if (provider === 'gitlab') {
      const { integration } = await services.integrations.create(owner, project.id, {
        provider,
        repo,
        token: 'test-token',
        pushNewIssues,
      });
      return integration;
    }
    const { integrationId } = await connectGitHubRepository(env, project.id, repo, {
      pushNewIssues,
    });
    return services.integrations.get(owner, integrationId);
  };
  const a = await connect('github', 'acme/a', true);
  const b = await connect('gitlab', 'acme/b', false);
  await env.jobs.boss.deleteAllJobs();
  const targetsOf = async (issueId: string) =>
    (
      await db
        .select({ integrationId: issueSyncTargets.integrationId })
        .from(issueSyncTargets)
        .where(eq(issueSyncTargets.issueId, issueId as never))
    )
      .map((row) => row.integrationId)
      .sort();
  return { owner, reporter, project, a, b, connect, targetsOf };
}

describe.skipIf(!testDatabaseUrl)('repositories', () => {
  const t = useTestDatabase();

  test('anyone who can read the project sees its repositories and which are selected by default', async () => {
    const env = t();
    const s = await setup(env);
    const list = await env.services.repositories.listForProject(s.reporter, s.project.id);
    expect(list.map((r) => [r.provider, r.repo, r.selectedByDefault])).toEqual([
      ['github', 'acme/a', true],
      ['gitlab', 'acme/b', false],
    ]);
  });

  test('a new issue targets the chosen repositories, by id or path, or the defaults', async () => {
    const env = t();
    const s = await setup(env);
    const create = (repositories?: string[]) =>
      env.services.issues.create(s.owner, s.project.id, {
        title: 'x',
        ...(repositories && { repositories }),
      });
    expect(await s.targetsOf((await create()).id)).toEqual([s.a.id]);
    expect(await s.targetsOf((await create([s.b.id, 'ACME/A'])).id)).toEqual(
      [s.a.id, s.b.id].sort(),
    );
    const none = await create([]);
    expect(await s.targetsOf(none.id)).toEqual([]);
    expect(await env.jobs.boss.findJobs('sync.push-issue')).toHaveLength(2);
  });

  test('a repository the project does not have, or a path two repositories share, is refused', async () => {
    const env = t();
    const s = await setup(env);
    const create = (repositories: string[]) =>
      env.services.issues.create(s.owner, s.project.id, { title: 'x', repositories });
    await expect(create(['acme/other'])).rejects.toThrow(
      'acme/other is not a repository connected to this project. Connected repositories: acme/a, acme/b.',
    );
    await s.connect('gitlab', 'acme/a', false);
    await expect(create(['acme/a'])).rejects.toThrow(InvalidInputError);
    await expect(create(['acme/a'])).rejects.toThrow('Pass the repository');
  });

  test('a paused repository selected by default still gets the issue, for when sync resumes', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.integrations.update(s.owner, s.a.id, { status: 'paused' });
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'x' });
    expect(await s.targetsOf(issue.id)).toEqual([s.a.id]);
  });

  test('a member opens an issue in another repository; a reporter may not', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await env.services.issues.create(s.owner, s.project.id, {
      title: 'x',
      repositories: [],
    });
    await expect(
      env.services.repositories.addToIssue(s.reporter, issue.id, 'acme/b'),
    ).rejects.toThrow(ForbiddenError);
    const after = await env.services.repositories.addToIssue(s.owner, issue.id, 'acme/b');
    expect(after.map((r) => [r.repo, r.state])).toEqual([
      ['acme/a', 'available'],
      ['acme/b', 'pending'],
    ]);
    await env.services.repositories.addToIssue(s.owner, issue.id, 'acme/b');
    expect(await s.targetsOf(issue.id)).toEqual([s.b.id]);
    expect(await env.jobs.boss.findJobs('sync.push-issue')).toHaveLength(1);
  });
});

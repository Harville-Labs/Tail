import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { integrations } from '../db/schema/index.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from './errors.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const member = await createUser(db, { name: 'Member' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
  return { owner, member, project };
}

const gitlab = { provider: 'gitlab' as const, repo: 'acme/app', token: 'glpat-secret' };

describe.skipIf(!testDatabaseUrl)('integrations', () => {
  const t = useTestDatabase();

  test('creating one seals its secrets, schedules a poll, and polls right away', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { integration, webhookSecret } = await env.services.integrations.create(
      owner,
      project.id,
      gitlab,
    );
    expect(integration).toMatchObject({
      provider: 'gitlab',
      baseUrl: 'https://gitlab.com',
      repo: 'acme/app',
      pushNewIssues: false,
      status: 'active',
    });
    expect(JSON.stringify(integration)).not.toContain(gitlab.token);
    const [row] = await env.db
      .select()
      .from(integrations)
      .where(eq(integrations.id, integration.id));
    expect(row?.tokenCiphertext).not.toContain(gitlab.token);
    expect(env.secrets.open(row?.tokenCiphertext ?? '')).toBe(gitlab.token);
    expect(await env.services.integrations.webhookSecret(owner, integration.id)).toBe(
      webhookSecret,
    );
    const schedule = await env.jobs.boss.getSchedule('sync.poll', integration.id);
    expect(schedule?.cron).toBe('*/5 * * * *');
    const polls = (await env.jobs.boss.findJobs('sync.poll')).map((job) => job.data);
    expect(polls).toEqual([{ integrationId: integration.id }]);
  });

  test('only maintainers and owners manage integrations', async () => {
    const env = t();
    const { owner, member, project } = await setup(env);
    await expect(env.services.integrations.create(member, project.id, gitlab)).rejects.toThrow(
      ForbiddenError,
    );
    const { integration } = await env.services.integrations.create(owner, project.id, gitlab);
    await expect(env.services.integrations.list(member, project.id)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(env.services.integrations.webhookSecret(member, integration.id)).rejects.toThrow(
      ForbiddenError,
    );
    const stranger = await createUser(env.db);
    await expect(env.services.integrations.get(stranger, integration.id)).rejects.toThrow(
      NotFoundError,
    );
  });

  test('a repository is linked to a project once, and bad input is rejected', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await env.services.integrations.create(owner, project.id, gitlab);
    await expect(env.services.integrations.create(owner, project.id, gitlab)).rejects.toThrow(
      ConflictError,
    );
    await expect(
      env.services.integrations.create(owner, project.id, { ...gitlab, repo: 'not a repo' }),
    ).rejects.toThrow(InvalidInputError);
    await expect(
      env.services.integrations.create(owner, project.id, { ...gitlab, baseUrl: 'ftp://x' }),
    ).rejects.toThrow(InvalidInputError);
    const enterprise = await env.services.integrations.create(owner, project.id, {
      ...gitlab,
      baseUrl: 'https://gitlab.example.com/',
    });
    expect(enterprise.integration.baseUrl).toBe('https://gitlab.example.com');
  });

  test('saving a new token clears an error and resumes sync; removing unschedules', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { integration } = await env.services.integrations.create(owner, project.id, gitlab);
    const paused = await env.services.integrations.update(owner, integration.id, {
      status: 'paused',
      pushNewIssues: true,
    });
    expect(paused).toMatchObject({ status: 'paused', pushNewIssues: true });

    await env.db
      .update(integrations)
      .set({ status: 'error', lastError: 'GitHub refused the token (HTTP 401).' })
      .where(eq(integrations.id, integration.id));
    await env.jobs.boss.deleteAllJobs();
    const resumed = await env.services.integrations.update(owner, integration.id, {
      token: 'glpat-new',
    });
    expect(resumed).toMatchObject({ status: 'active', lastError: null });
    expect(await env.jobs.boss.findJobs('sync.poll')).toHaveLength(1);

    await env.services.integrations.remove(owner, integration.id);
    expect(await env.services.integrations.list(owner, project.id)).toEqual([]);
    expect(await env.jobs.boss.getSchedule('sync.poll', integration.id)).toBeNull();
  });

  test('saving settings leaves a stopped integration stopped; Resume restarts it', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { integration } = await env.services.integrations.create(owner, project.id, gitlab);
    await env.db
      .update(integrations)
      .set({ status: 'error', lastError: 'GitHub refused the token (HTTP 401).' })
      .where(eq(integrations.id, integration.id));
    await env.jobs.boss.deleteAllJobs();

    const saved = await env.services.integrations.update(owner, integration.id, {
      status: 'active',
      pushNewIssues: true,
    });
    expect(saved).toMatchObject({ status: 'error', pushNewIssues: true });
    expect(await env.jobs.boss.findJobs('sync.poll')).toEqual([]);

    const resumed = await env.services.integrations.resume(owner, integration.id);
    expect(resumed).toMatchObject({ status: 'active', lastError: null });
    expect(await env.jobs.boss.findJobs('sync.poll')).toHaveLength(1);
  });

  test('resuming or saving a new token lets sync try deleting issues again', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { integration } = await env.services.integrations.create(owner, project.id, gitlab);
    const refused = async () => {
      await env.db
        .update(integrations)
        .set({ unsupportedFields: ['estimate', 'issue.delete'] })
        .where(eq(integrations.id, integration.id));
    };
    const remembered = async () =>
      (await env.db.select().from(integrations).where(eq(integrations.id, integration.id)))[0]
        ?.unsupportedFields;

    await refused();
    await env.services.integrations.resume(owner, integration.id);
    expect(await remembered()).toEqual(['estimate']);

    await refused();
    await env.services.integrations.update(owner, integration.id, { pushNewIssues: true });
    expect(await remembered()).toEqual(['estimate', 'issue.delete']);
    await env.services.integrations.update(owner, integration.id, { token: 'glpat-planner' });
    expect(await remembered()).toEqual(['estimate']);
  });

  test('a full resync restarts the walk from the import scope; a plain one keeps the cursor', async () => {
    const env = t();
    const { owner, project, member } = await setup(env);
    const { integration } = await env.services.integrations.create(owner, project.id, {
      ...gitlab,
      importScope: 'since',
      importSince: new Date('2026-01-01T00:00:00Z'),
    });
    const resting = { since: '2026-11-01T00:00:00.000Z', page: 1, openOnly: false };
    await env.db
      .update(integrations)
      .set({ pollCursor: resting })
      .where(eq(integrations.id, integration.id));
    const cursor = async () =>
      (await env.db.select().from(integrations).where(eq(integrations.id, integration.id)))[0]
        ?.pollCursor;

    await env.services.integrations.resync(owner, integration.id, { full: false });
    expect(await cursor()).toEqual(resting);
    await env.services.integrations.resync(owner, integration.id, { full: true });
    expect(await cursor()).toEqual({
      since: '2026-01-01T00:00:00.000Z',
      page: 1,
      openOnly: false,
    });
    await expect(
      env.services.integrations.resync(member, integration.id, { full: true }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  test('importing since a date needs the date', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await expect(
      env.services.integrations.create(owner, project.id, { ...gitlab, importScope: 'since' }),
    ).rejects.toBeInstanceOf(InvalidInputError);
  });

  test('GitHub repositories cannot be connected with a token', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await expect(
      env.services.integrations.create(owner, project.id, {
        ...gitlab,
        provider: 'github' as never,
      }),
    ).rejects.toBeInstanceOf(InvalidInputError);
  });

  test('a GitHub App integration has no token or webhook secret to change', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/app');
    expect(await env.services.integrations.webhookSecret(owner, integrationId)).toBeNull();
    expect((await env.services.integrations.get(owner, integrationId)).webhookUrl).toBe(
      `${env.config.origin}/webhooks/github`,
    );
    await expect(
      env.services.integrations.update(owner, integrationId, { token: 'ghp_nope' }),
    ).rejects.toBeInstanceOf(InvalidInputError);
  });
});

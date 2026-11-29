import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { integrations } from '../db/schema/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from './errors.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const member = await createUser(db, { name: 'Member' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
  return { owner, member, project };
}

const github = { provider: 'github' as const, repo: 'acme/app', token: 'github_pat_secret' };

describe.skipIf(!testDatabaseUrl)('integrations', () => {
  const t = useTestDatabase();

  test('creating one seals its secrets, schedules a poll, and polls right away', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { integration, webhookSecret } = await env.services.integrations.create(
      owner,
      project.id,
      github,
    );
    expect(integration).toMatchObject({
      provider: 'github',
      baseUrl: 'https://api.github.com',
      repo: 'acme/app',
      pushNewIssues: false,
      status: 'active',
    });
    expect(JSON.stringify(integration)).not.toContain(github.token);
    const [row] = await env.db
      .select()
      .from(integrations)
      .where(eq(integrations.id, integration.id));
    expect(row?.tokenCiphertext).not.toContain(github.token);
    expect(env.secrets.open(row?.tokenCiphertext ?? '')).toBe(github.token);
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
    await expect(env.services.integrations.create(member, project.id, github)).rejects.toThrow(
      ForbiddenError,
    );
    const { integration } = await env.services.integrations.create(owner, project.id, github);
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
    await env.services.integrations.create(owner, project.id, github);
    await expect(env.services.integrations.create(owner, project.id, github)).rejects.toThrow(
      ConflictError,
    );
    await expect(
      env.services.integrations.create(owner, project.id, { ...github, repo: 'not a repo' }),
    ).rejects.toThrow(InvalidInputError);
    await expect(
      env.services.integrations.create(owner, project.id, { ...github, baseUrl: 'ftp://x' }),
    ).rejects.toThrow(InvalidInputError);
    const enterprise = await env.services.integrations.create(owner, project.id, {
      ...github,
      baseUrl: 'https://github.example.com/api/v3/',
    });
    expect(enterprise.integration.baseUrl).toBe('https://github.example.com/api/v3');
  });

  test('saving a new token clears an error and resumes sync; removing unschedules', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const { integration } = await env.services.integrations.create(owner, project.id, github);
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
      token: 'github_pat_new',
    });
    expect(resumed).toMatchObject({ status: 'active', lastError: null });
    expect(await env.jobs.boss.findJobs('sync.poll')).toHaveLength(1);

    await env.services.integrations.remove(owner, integration.id);
    expect(await env.services.integrations.list(owner, project.id)).toEqual([]);
    expect(await env.jobs.boss.getSchedule('sync.poll', integration.id)).toBeNull();
  });
});

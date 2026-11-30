import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createSigner, deriveKey } from '../crypto.ts';
import { githubApps, githubInstallationProjects, integrations } from '../db/schema/index.ts';
import { fakeGitHubApp } from '../providers/github-app-fake.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from './errors.ts';

const github = fakeGitHubApp();

/** The `state` GitHub hands back: the query parameter of the URL Tail sent the browser to. */
const stateOf = (url: string) => new URL(url).searchParams.get('state') ?? '';

async function setup(env: TestDb) {
  const admin = await createUser(env.db, { name: 'Admin', instanceRole: 'admin' });
  const owner = await createUser(env.db, { name: 'Owner' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  return { admin, owner, project };
}

async function createApp(env: TestDb, admin: Awaited<ReturnType<typeof setup>>['admin']) {
  const form = await env.services.githubApp.startManifest(admin, { organization: 'acme' });
  await env.services.githubApp.finishManifest(admin, {
    code: 'good-code',
    state: stateOf(form.action),
  });
  return form;
}

describe.skipIf(!testDatabaseUrl)('the GitHub App', () => {
  const t = useTestDatabase({ fetch: github.fetch });

  test('an admin creates it from a manifest; its keys and secrets are stored sealed', async () => {
    const env = t();
    const { admin, owner } = await setup(env);
    await expect(env.services.githubApp.startManifest(owner, {})).rejects.toThrow(ForbiddenError);
    const form = await createApp(env, admin);
    expect(form.action).toStartWith(
      'https://github.com/organizations/acme/settings/apps/new?state=',
    );
    expect(JSON.parse(form.manifest)).toMatchObject({
      hook_attributes: { url: `${env.config.origin}/webhooks/github` },
    });
    expect(await env.services.githubApp.get(admin)).toMatchObject({
      slug: 'tail-example',
      appId: github.appId,
      ownerLogin: 'acme',
    });
    const [row] = await env.db.select().from(githubApps);
    for (const sealed of [row?.privateKeyCiphertext, row?.webhookSecretCiphertext]) {
      expect(sealed).toStartWith('v1.');
      expect(sealed).not.toContain('BEGIN');
    }
    expect(env.secrets.open(row?.webhookSecretCiphertext ?? '')).toBe('webhook-secret-value');
    expect(row?.manifestVersion).toBe(2);
    await expect(env.services.githubApp.startManifest(admin, {})).rejects.toThrow(ConflictError);
  });

  test('the manifest state is refused once it expires or for another admin', async () => {
    const env = t();
    const { admin } = await setup(env);
    const other = await createUser(env.db, { instanceRole: 'admin' });
    const form = await env.services.githubApp.startManifest(admin, {});
    await expect(
      env.services.githubApp.finishManifest(other, {
        code: 'good-code',
        state: stateOf(form.action),
      }),
    ).rejects.toThrow(ForbiddenError);
    const signer = createSigner(deriveKey(env.config.secretKey, 'github-app'));
    const expired = signer.sign(
      'manifest',
      { userId: admin.userId, webUrl: 'https://github.com', returnTo: 'admin' },
      -1,
    );
    await expect(
      env.services.githubApp.finishManifest(admin, { code: 'good-code', state: expired }),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      env.services.githubApp.finishManifest(admin, {
        code: 'used-code',
        state: stateOf(form.action),
      }),
    ).rejects.toThrow(InvalidInputError);
    expect(await env.services.githubApp.get(admin)).toBeNull();
  });

  test('installing it for a project lets that project connect the repositories it sees', async () => {
    const env = t();
    const { admin, owner, project } = await setup(env);
    await createApp(env, admin);
    const link = await env.services.githubApp.installUrl(owner, project.id);
    expect(link).toStartWith('https://github.com/apps/tail-example/installations/new?state=');
    github.install(501, 'acme', ['acme/app', 'acme/web']);

    const done = await env.services.githubApp.finishInstall(owner, {
      installationId: 501,
      state: stateOf(link),
    });
    expect(done).toEqual({ projectId: project.id, installationId: 501 });
    expect(await env.services.githubApp.installations(owner, project.id)).toMatchObject([
      { installationId: 501, accountLogin: 'acme', suspended: false },
    ]);
    const choices = await env.services.githubApp.repositories(owner, project.id, 501);
    expect(choices.map((c) => [c.fullName, c.connected])).toEqual([
      ['acme/app', false],
      ['acme/web', false],
    ]);

    const [connected] = await env.services.githubApp.connect(owner, project.id, {
      installationId: 501,
      repos: ['acme/app'],
    });
    expect(connected).toMatchObject({
      provider: 'github',
      repo: 'acme/app',
      githubInstallationId: 501,
      status: 'active',
      webhookUrl: `${env.config.origin}/webhooks/github`,
    });
    const [row] = await env.db.select().from(integrations);
    expect(row).toMatchObject({ tokenCiphertext: null, webhookSecretCiphertext: null });
    expect(await env.jobs.boss.getSchedule('sync.poll', connected?.id ?? '')).not.toBeNull();
    const again = await env.services.githubApp.repositories(owner, project.id, 501);
    expect(again.find((c) => c.fullName === 'acme/app')?.connected).toBe(true);
    await expect(
      env.services.githubApp.connect(owner, project.id, {
        installationId: 501,
        repos: ['acme/secret'],
      }),
    ).rejects.toThrow(InvalidInputError);
  });

  test('an installation made before the flow began is only for admins or projects that have it', async () => {
    const env = t();
    const { admin, owner, project } = await setup(env);
    await createApp(env, admin);
    github.install(502, 'someone-else', ['someone-else/private'], new Date('2026-01-01'));
    const link = await env.services.githubApp.installUrl(owner, project.id);
    await expect(
      env.services.githubApp.finishInstall(owner, { installationId: 502, state: stateOf(link) }),
    ).rejects.toThrow(ForbiddenError);
    await expect(env.services.githubApp.repositories(owner, project.id, 502)).rejects.toThrow(
      NotFoundError,
    );

    const adminLink = await env.services.githubApp.installUrl(admin, project.id);
    await env.services.githubApp.finishInstall(admin, {
      installationId: 502,
      state: stateOf(adminLink),
    });
    expect(await env.db.select().from(githubInstallationProjects)).toHaveLength(1);
    expect(await env.services.githubApp.repositories(owner, project.id, 502)).toHaveLength(1);
  });

  test('an installation of some other app is not found', async () => {
    const env = t();
    const { admin, owner, project } = await setup(env);
    await createApp(env, admin);
    const link = await env.services.githubApp.installUrl(owner, project.id);
    await expect(
      env.services.githubApp.finishInstall(owner, { installationId: 999, state: stateOf(link) }),
    ).rejects.toThrow(NotFoundError);
  });

  test('connecting a paused repository again resumes it; removing the app pauses them all', async () => {
    const env = t();
    const { admin, owner, project } = await setup(env);
    await createApp(env, admin);
    github.install(503, 'acme', ['acme/app']);
    const link = await env.services.githubApp.installUrl(owner, project.id);
    await env.services.githubApp.finishInstall(owner, {
      installationId: 503,
      state: stateOf(link),
    });
    const [first] = await env.services.githubApp.connect(owner, project.id, {
      installationId: 503,
      repos: ['acme/app'],
    });
    await env.db
      .update(integrations)
      .set({ status: 'paused', lastError: 'lost access', githubInstallationId: null })
      .where(eq(integrations.id, first?.id ?? ('' as never)));
    const [again] = await env.services.githubApp.connect(owner, project.id, {
      installationId: 503,
      repos: ['acme/app'],
    });
    expect(again).toMatchObject({ id: first?.id, status: 'active', lastError: null });

    await env.services.githubApp.remove(admin);
    expect(await env.services.githubApp.get(admin)).toBeNull();
    const [row] = await env.db.select().from(integrations);
    expect(row).toMatchObject({ status: 'paused', githubInstallationId: null });
    expect(row?.lastError).toContain('removed from this instance');
  });
});

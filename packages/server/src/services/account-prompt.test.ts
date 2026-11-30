import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { accountPrompts, externalLinks, githubApps, integrations } from '../db/schema/index.ts';
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from '../testing.ts';

const GITLAB = 'https://gitlab.example';

async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const ada = await createUser(env.db, { name: 'Ada' });
  const outsider = await createUser(env.db, { name: 'Outsider' });
  const project = await env.services.projects.create(owner, { key: 'WA', name: 'Web app' });
  await env.services.memberships.add(owner, project.id, { email: ada.email, role: 'member' });
  const { integrationId } = await connectGitHubRepository(env, project.id, 'acme/web-app');
  return { owner, ada, outsider, project, integrationId };
}

async function addGitLab(
  env: TestDb,
  projectId: Awaited<ReturnType<typeof setup>>['project']['id'],
) {
  await env.db.insert(integrations).values({
    projectId,
    provider: 'gitlab',
    baseUrl: GITLAB,
    repo: 'acme/api',
    tokenCiphertext: env.secrets.seal('glpat-test'),
    webhookSecretCiphertext: env.secrets.seal('hook-secret'),
  });
}

describe.skipIf(!testDatabaseUrl)('the link-your-accounts step', () => {
  const t = useTestDatabase();

  test('a member of a project synced with GitHub is asked to link GitHub', async () => {
    const env = t();
    const s = await setup(env);
    expect(await env.services.accountPrompt.status(s.ada)).toEqual({
      steps: [
        {
          provider: 'github',
          baseUrl: 'https://api.github.com',
          webUrl: 'https://github.com',
          login: null,
        },
      ],
      due: true,
      githubRedirectReady: false,
    });
  });

  test('someone in no synced project is not asked', async () => {
    const env = t();
    const s = await setup(env);
    expect(await env.services.accountPrompt.status(s.outsider)).toMatchObject({
      steps: [],
      due: false,
    });
  });

  test('a paused integration asks nobody', async () => {
    const env = t();
    const s = await setup(env);
    await env.db.update(integrations).set({ status: 'paused' });
    expect((await env.services.accountPrompt.status(s.ada)).due).toBe(false);
  });

  test('once linked the step shows the login and stops asking', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.accountLinks.setByAdmin(
      await createUser(env.db, { instanceRole: 'admin' }),
      {
        userId: s.ada.userId,
        provider: 'github',
        baseUrl: 'https://api.github.com',
        login: 'ada-gh',
      },
    );
    const status = await env.services.accountPrompt.status(s.ada);
    expect(status.steps.map((step) => step.login)).toEqual(['ada-gh']);
    expect(status.due).toBe(false);
  });

  test('Skip for now is stored, and a GitLab that becomes relevant later asks again', async () => {
    const env = t();
    const s = await setup(env);
    await env.services.accountPrompt.dismiss(s.ada);
    const [row] = await env.db
      .select()
      .from(accountPrompts)
      .where(eq(accountPrompts.userId, s.ada.userId));
    expect(row?.dismissedTargets).toEqual(['github https://api.github.com']);
    expect(row?.dismissedAt).toBeInstanceOf(Date);
    expect((await env.services.accountPrompt.status(s.ada)).due).toBe(false);

    await addGitLab(env, s.project.id);
    const later = await env.services.accountPrompt.status(s.ada);
    expect(later.due).toBe(true);
    expect(later.steps.map((step) => step.provider)).toEqual(['github', 'gitlab']);

    await env.services.accountPrompt.dismiss(s.ada);
    const [again] = await env.db
      .select()
      .from(accountPrompts)
      .where(eq(accountPrompts.userId, s.ada.userId));
    expect(again?.dismissedTargets).toEqual(['github https://api.github.com', `gitlab ${GITLAB}`]);
    expect((await env.services.accountPrompt.status(s.ada)).due).toBe(false);
  });

  test('a confirmed redirect URI makes GitHub linking ready', async () => {
    const env = t();
    const s = await setup(env);
    await env.db.update(githubApps).set({ callbackConfirmedAt: new Date() });
    expect((await env.services.accountPrompt.status(s.ada)).githubRedirectReady).toBe(true);
  });

  test('the issue hint shows for an unmapped GitHub assignee until the viewer links or hides it', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Crash' });
    const link = {
      integrationId: s.integrationId,
      kind: 'issue' as const,
      issueId: issue.id,
      externalId: '1',
      externalNumber: 1,
      externalUrl: 'https://github.com/acme/web-app/issues/1',
    };
    await env.db.insert(externalLinks).values(link);
    expect(await env.services.accountPrompt.issueHint(s.ada, issue.id)).toEqual([]);

    await env.db.update(externalLinks).set({ unmatchedAssignees: ['ada-gh'] });
    expect(await env.services.accountPrompt.issueHint(s.ada, issue.id)).toEqual(['github']);
    await expect(env.services.accountPrompt.issueHint(s.outsider, issue.id)).rejects.toThrow();

    await env.services.accountPrompt.dismissIssueHint(s.ada);
    expect(await env.services.accountPrompt.issueHint(s.ada, issue.id)).toEqual([]);
    expect(await env.services.accountPrompt.issueHint(s.owner, issue.id)).toEqual(['github']);
    expect((await env.services.accountPrompt.status(s.ada)).due).toBe(true);
  });

  test('the issue hint is gone once the viewer has a GitHub link', async () => {
    const env = t();
    const s = await setup(env);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: 'Crash' });
    await env.db.insert(externalLinks).values({
      integrationId: s.integrationId,
      kind: 'issue',
      issueId: issue.id,
      externalId: '1',
      externalNumber: 1,
      externalUrl: 'https://github.com/acme/web-app/issues/1',
      unmatchedAssignees: ['hubot'],
    });
    await env.services.accountLinks.setByAdmin(
      await createUser(env.db, { instanceRole: 'admin' }),
      {
        userId: s.owner.userId,
        provider: 'github',
        baseUrl: 'https://api.github.com',
        login: 'owner-gh',
      },
    );
    expect(await env.services.accountPrompt.issueHint(s.owner, issue.id)).toEqual([]);
  });
});

import { describe, expect, test } from 'bun:test';
import { githubApps } from '../db/schema/index.ts';
import { fakeGitHubApp } from '../providers/github-app-fake.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ForbiddenError } from './errors.ts';

const github = fakeGitHubApp();

/** An app as an older Tail registered it: manifest version 1, its redirect URI never confirmed. */
async function olderApp(env: TestDb) {
  const admin = await createUser(env.db, { name: 'Admin', instanceRole: 'admin' });
  const form = await env.services.githubApp.startManifest(admin, { organization: 'acme' });
  await env.services.githubApp.finishManifest(admin, {
    code: 'good-code',
    state: new URL(form.action).searchParams.get('state') ?? '',
  });
  await env.db.update(githubApps).set({ manifestVersion: 1 });
  return admin;
}

describe.skipIf(!testDatabaseUrl)('the GitHub App update checklist', () => {
  const t = useTestDatabase({ fetch: github.fetch });

  test('an older app lists the redirect URI and the events GitHub says it lacks', async () => {
    const env = t();
    const admin = await olderApp(env);
    github.setEvents([
      'issues',
      'issue_comment',
      'pull_request',
      'sub_issues',
      'issue_dependencies',
    ]);
    expect(await env.services.githubAppChecklist.get(admin)).toEqual({
      settingsUrl: 'https://github.com/organizations/acme/settings/apps/tail-example',
      redirectUri: {
        url: `${env.config.origin.replace(/\/+$/, '')}/settings/account/github/callback`,
        done: false,
      },
      events: { missing: ['label', 'milestone'], error: null },
      done: false,
    });
    expect(await env.services.githubAppChecklist.redirectUriReady()).toBe(false);
  });

  test('adding the events on GitHub and confirming the redirect URI completes it', async () => {
    const env = t();
    const admin = await olderApp(env);
    github.setEvents(['issues', 'issue_comment', 'pull_request', 'sub_issues']);
    expect((await env.services.githubAppChecklist.get(admin))?.events.missing).toEqual([
      'label',
      'milestone',
      'issue_dependencies',
    ]);
    github.setEvents([
      'issues',
      'issue_comment',
      'label',
      'milestone',
      'pull_request',
      'sub_issues',
      'issue_dependencies',
    ]);
    await env.services.githubAppChecklist.confirmRedirectUri(admin);
    const checklist = await env.services.githubAppChecklist.get(admin);
    expect(checklist?.redirectUri.done).toBe(true);
    expect(checklist?.events).toEqual({ missing: [], error: null });
    expect(checklist?.done).toBe(true);
    expect(await env.services.githubAppChecklist.redirectUriReady()).toBe(true);
  });

  test('an app from the current manifest already has its redirect URI', async () => {
    const env = t();
    const admin = await olderApp(env);
    await env.db.update(githubApps).set({ manifestVersion: 2 });
    expect((await env.services.githubAppChecklist.get(admin))?.redirectUri.done).toBe(true);
  });

  test('only admins see it or confirm the redirect URI; with no app there is nothing', async () => {
    const env = t();
    const admin = await createUser(env.db, { instanceRole: 'admin' });
    const someone = await createUser(env.db);
    expect(await env.services.githubAppChecklist.get(admin)).toBeNull();
    expect(await env.services.githubAppChecklist.redirectUriReady()).toBeNull();
    await expect(env.services.githubAppChecklist.get(someone)).rejects.toThrow(ForbiddenError);
    await expect(env.services.githubAppChecklist.confirmRedirectUri(someone)).rejects.toThrow(
      ForbiddenError,
    );
  });
});

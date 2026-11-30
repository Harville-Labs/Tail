/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  connectGitHubRepository,
  createUser,
  TEST_APP_WEBHOOK_SECRET,
  testDatabaseUrl,
  useTestDatabase,
} from '@tail/server/testing';
import { connect, setup, text, tokenFor } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('MCP projects, people, labels, and statuses', () => {
  const t = useTestDatabase();

  test('get_project, list_members, and assigning by name', async () => {
    const env = t();
    const { owner, viewer, project } = await setup(env);
    const ada = await createUser(env.db, { name: 'Ada Lovelace' });
    await env.services.memberships.add(owner, project.id, { email: ada.email, role: 'member' });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const got = await client.callTool({ name: 'get_project', arguments: { project: 'tail' } });
    expect(text(got)).toBe(
      'TAIL: Tail (your role: owner)\n(no description)\nRepositories: none connected\nCycles: off · Watching: no',
    );
    const members = await client.callTool({ name: 'list_members', arguments: { project: 'TAIL' } });
    expect(text(members)).toContain(`Ada Lovelace <${ada.email}> member`);
    expect(text(members)).toContain(`<${viewer.email}> viewer`);
    const created = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'For Ada', assignee: 'ada lovelace' },
    });
    expect(text(created)).toContain('Assignee: Ada Lovelace');
    const watched = await client.callTool({
      name: 'watch_project',
      arguments: { project: 'TAIL', watching: true },
    });
    expect(text(watched)).toBe('Watching TAIL.');
    expect(await env.services.alertSettings.projectWatching(owner, project.id)).toBe(true);
  });

  test('create_project makes the caller owner, and search_issues spans projects', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await env.services.issues.create(owner, project.id, { title: 'Login crash' });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const created = await client.callTool({
      name: 'create_project',
      arguments: { key: 'ops', name: 'Operations' },
    });
    expect(text(created)).toStartWith('Created OPS.\n\nOPS: Operations (your role: owner)');
    await client.callTool({
      name: 'create_issue',
      arguments: { project: 'OPS', title: 'Crash in deploy' },
    });
    await client.callTool({
      name: 'create_issue',
      arguments: { project: 'OPS', title: 'Slow page' },
    });
    const found = await client.callTool({ name: 'search_issues', arguments: { text: 'crash' } });
    expect(text(found)).toMatch(/^All projects:\nOPS-1 .+ Crash in deploy\nTAIL-1 .+ Login crash$/);
  });

  test('a maintainer manages labels and statuses by name', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await env.services.issues.create(owner, project.id, { title: 'Stuck', status: 'In progress' });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const labels = await client.callTool({
      name: 'create_label',
      arguments: { project: 'TAIL', name: 'ui', color: '#6E56CF', description: 'Screens' },
    });
    expect(text(labels)).toBe('TAIL labels: bug, ui');
    const renamed = await client.callTool({
      name: 'update_label',
      arguments: { project: 'TAIL', label: 'UI', name: 'design', description: 'Design work' },
    });
    expect(text(renamed)).toBe('TAIL labels: bug, design');
    expect(renamed.structuredContent).toMatchObject({
      labels: [{ name: 'bug' }, { name: 'design', color: '#6e56cf', description: 'Design work' }],
    });
    const deleted = await client.callTool({
      name: 'delete_label',
      arguments: { project: 'TAIL', label: 'bug' },
    });
    expect(text(deleted)).toBe('TAIL labels: design');

    const added = await client.callTool({
      name: 'create_status',
      arguments: { project: 'TAIL', name: 'Blocked', category: 'started' },
    });
    expect(text(added)).toContain('In progress (started), Blocked (started)');
    const moved = await client.callTool({
      name: 'update_status',
      arguments: { project: 'TAIL', status: 'blocked', name: 'On hold', position: 0 },
    });
    expect(text(moved)).toContain('On hold (started), In progress (started)');
    const needsTarget = await client.callTool({
      name: 'delete_status',
      arguments: { project: 'TAIL', status: 'In progress' },
    });
    expect(text(needsTarget)).toBe(
      'Invalid input: 1 issue is in In progress. Choose a status to move it to.',
    );
    const removed = await client.callTool({
      name: 'delete_status',
      arguments: { project: 'TAIL', status: 'In progress', move_to: 'On hold' },
    });
    expect(text(removed)).not.toContain('In progress');
    expect((await env.services.issues.getByKey(owner, 'TAIL-1')).status.name).toBe('On hold');
  });

  test('a member may not manage labels, and the error carries its code', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const bea = await createUser(env.db, { name: 'Bea' });
    await env.services.memberships.add(owner, project.id, { email: bea.email, role: 'member' });
    const client = await connect(env, await tokenFor(env, bea, ['read', 'write']));
    const refused = await client.callTool({
      name: 'create_label',
      arguments: { project: 'TAIL', name: 'ui' },
    });
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent).toEqual({
      error: { code: 'forbidden', message: 'You may not manage labels in this project.' },
    });
  });

  test('list_integrations and list_intake_keys show health and public keys, never secrets', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await env.services.intakeKeys.create(owner, project.id, { name: 'Website' });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const keys = await client.callTool({
      name: 'list_intake_keys',
      arguments: { project: 'TAIL' },
    });
    expect(text(keys)).toMatch(/^Website: tail_pk_\S+, origins none listed$/);
    const integrations = await client.callTool({
      name: 'list_integrations',
      arguments: { project: 'TAIL' },
    });
    expect(text(integrations)).toBe('TAIL has no GitHub or GitLab integrations.');
    await connectGitHubRepository(env, project.id, 'acme/app', { pushNewIssues: true });
    const connected = await client.callTool({
      name: 'list_integrations',
      arguments: { project: 'TAIL' },
    });
    expect(text(connected)).toStartWith('github acme/app: active, webhooks no delivery yet');
    const everything = JSON.stringify(connected);
    for (const secret of [TEST_APP_WEBHOOK_SECRET, 'client-secret', 'not a key', 'Ciphertext']) {
      expect(everything).not.toContain(secret);
    }
    const repos = await client.callTool({ name: 'get_project', arguments: { project: 'TAIL' } });
    expect(text(repos)).toContain('Repositories: acme/app (github, default)');
  });
});

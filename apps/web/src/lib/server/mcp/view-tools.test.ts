import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { connect, text, tokenFor } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('MCP saved views and bulk edit', () => {
  const t = useTestDatabase();

  test('list_views and apply_view return a shared view and the issues it shows', async () => {
    const env = t();
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    await env.services.issues.create(owner, project.id, { title: 'Crash', priority: 'urgent' });
    await env.services.issues.create(owner, project.id, { title: 'Typo', priority: 'low' });
    const view = await env.services.views.create(owner, project.id, {
      name: 'Urgent',
      page: 'list',
      query: 'priority=urgent&sprint=next',
      shared: true,
    });
    const client = await connect(env, await tokenFor(env, owner, ['read']));
    const listed = await client.callTool({ name: 'list_views', arguments: { project: 'TAIL' } });
    expect(text(listed)).toBe(
      `Urgent (list, shared by Owner) id ${view.id}: priority=urgent&sprint=next`,
    );
    const applied = await client.callTool({ name: 'apply_view', arguments: { view: view.id } });
    expect(text(applied)).toContain('TAIL-1');
    expect(text(applied)).not.toContain('TAIL-2');
  });

  test('bulk_update_issues previews with dry_run, then changes by query', async () => {
    const env = t();
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    for (const title of ['One', 'Two']) {
      await env.services.issues.create(owner, project.id, { title, priority: 'high' });
    }
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const preview = await client.callTool({
      name: 'bulk_update_issues',
      arguments: { project: 'TAIL', query: 'priority=high', status: 'Done', dry_run: true },
    });
    expect(text(preview).split('\n')).toEqual([
      'Dry run, nothing changed. Moved 2 issues to Done',
      'TAIL-1: statusId',
      'TAIL-2: statusId',
    ]);
    expect((await env.services.issues.getByKey(owner, 'TAIL-1')).status.name).toBe('Triage');
    const done = await client.callTool({
      name: 'bulk_update_issues',
      arguments: { project: 'TAIL', keys: ['TAIL-1'], assignee: 'me', add_labels: [] },
    });
    expect(done.isError).toBe(true);
    const assigned = await client.callTool({
      name: 'bulk_update_issues',
      arguments: { project: 'TAIL', keys: ['TAIL-1', 'TAIL-2'], assignee: 'me' },
    });
    expect(text(assigned)).toStartWith('Updated 2 issues: assignee to Owner');
  });
});

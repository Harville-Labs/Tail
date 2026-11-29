import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { connect, text, tokenFor } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('MCP saved views and bulk edit', () => {
  const t = useTestDatabase();

  test('list_views shows filters by name, and apply_view takes a view name', async () => {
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
    expect(text(listed)).toBe(`Urgent (list, shared by Owner, id ${view.id}): priority=urgent`);
    const applied = await client.callTool({
      name: 'apply_view',
      arguments: { view: 'urgent', project: 'TAIL' },
    });
    expect(text(applied)).toContain('TAIL-1');
    expect(text(applied)).not.toContain('TAIL-2');
    const missing = await client.callTool({ name: 'apply_view', arguments: { view: 'Urgent' } });
    expect(text(missing)).toContain('No saved view in My issues is named "Urgent"');
  });

  test('create_view saves status and assignee names, and update_view replaces the filters', async () => {
    const env = t();
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    await env.services.issues.create(owner, project.id, {
      title: 'Mine',
      status: 'In progress',
      assigneeId: owner.userId,
    });
    await env.services.issues.create(owner, project.id, { title: 'Other', status: 'In progress' });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const saved = await client.callTool({
      name: 'create_view',
      arguments: {
        name: 'My work',
        project: 'TAIL',
        filter: { status: ['in progress'], assignee: 'me' },
      },
    });
    expect(text(saved)).toContain(`status=In progress assignee=${owner.email}`);
    const applied = await client.callTool({
      name: 'apply_view',
      arguments: { view: 'My work', project: 'TAIL' },
    });
    expect(text(applied)).toContain('TAIL-1');
    expect(text(applied)).not.toContain('TAIL-2');

    const updated = await client.callTool({
      name: 'update_view',
      arguments: { view: 'My work', project: 'TAIL', name: 'Started', filter: { state: 'all' } },
    });
    expect(text(updated)).toStartWith('Updated Started (list, personal');
    expect(text(updated)).toEndWith(': state=all');
    const deleted = await client.callTool({
      name: 'delete_view',
      arguments: { view: 'Started', project: 'TAIL' },
    });
    expect(text(deleted)).toBe('Deleted the view Started.');
    const left = await env.services.views.list(owner, { projectId: project.id, page: 'list' });
    expect(left).toEqual([]);
  });

  test('bulk_update_issues previews with dry_run, changes by filter, and undoes', async () => {
    const env = t();
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    for (const title of ['One', 'Two']) {
      await env.services.issues.create(owner, project.id, { title, priority: 'high' });
    }
    await env.services.issues.create(owner, project.id, { title: 'Three', priority: 'low' });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const preview = await client.callTool({
      name: 'bulk_update_issues',
      arguments: { project: 'TAIL', filter: { priority: ['high'] }, status: 'Done', dry_run: true },
    });
    expect(text(preview).split('\n')).toEqual([
      'Dry run, nothing changed. Moved 2 issues to Done',
      'TAIL-1: statusId',
      'TAIL-2: statusId',
    ]);
    expect((await env.services.issues.getByKey(owner, 'TAIL-1')).status.name).toBe('Triage');
    const both = await client.callTool({
      name: 'bulk_update_issues',
      arguments: { project: 'TAIL', keys: ['TAIL-1'], filter: {}, assignee: 'me' },
    });
    expect(text(both)).toBe('Invalid input: Give either keys or filter, not both.');
    const assigned = await client.callTool({
      name: 'bulk_update_issues',
      arguments: { project: 'TAIL', keys: ['TAIL-1', 'TAIL-2'], assignee: 'me' },
    });
    expect(text(assigned)).toStartWith('Updated 2 issues: assignee to Owner');
    const { bulkActionId } = assigned.structuredContent as { bulkActionId: string };
    const undone = await client.callTool({
      name: 'undo_bulk_update',
      arguments: { bulk_action: bulkActionId },
    });
    expect(undone.isError).toBeFalsy();
    expect((await env.services.issues.getByKey(owner, 'TAIL-1')).assignee).toBeNull();
  });
});

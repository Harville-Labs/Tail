/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { JobPayload } from '@tail/server';
import {
  connectGitHubRepository,
  createUser,
  testDatabaseUrl,
  useTestDatabase,
} from '@tail/server/testing';
import { connect, setup, text, tokenFor } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('MCP activity, watching, inbox, and repositories', () => {
  const t = useTestDatabase();

  test('list_issue_activity reads the timeline and watch_issue sets your watch state', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await env.services.issues.create(owner, project.id, { title: 'Crash' });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const got = await client.callTool({ name: 'get_issue', arguments: { key: 'TAIL-1' } });
    const { issue } = got.structuredContent as { issue: { version: number } };
    await client.callTool({
      name: 'update_issue',
      arguments: { key: 'TAIL-1', version: issue.version, priority: 'high' },
    });
    const activity = await client.callTool({
      name: 'list_issue_activity',
      arguments: { key: 'TAIL-1' },
    });
    expect(text(activity)).toMatch(
      /^TAIL-1 activity:\n\S+ Owner opened this issue\n\S+ Owner .*priority.*High/,
    );
    const muted = await client.callTool({
      name: 'watch_issue',
      arguments: { key: 'TAIL-1', watch: 'mute' },
    });
    expect(text(muted)).toBe('TAIL-1: You muted it and hear about it only when mentioned.');
    const watching = await client.callTool({
      name: 'watch_issue',
      arguments: { key: 'TAIL-1', watch: 'watch' },
    });
    expect(watching.structuredContent).toEqual({ key: 'TAIL-1', state: 'watching' });
  });

  test('edit_comment and delete_comment act on a comment by its number in get_issue', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const bea = await createUser(env.db, { name: 'Bea' });
    await env.services.memberships.add(owner, project.id, { email: bea.email, role: 'member' });
    const issue = await env.services.issues.create(owner, project.id, { title: 'Crash' });
    await env.services.comments.create(owner, issue.id, { body: 'First' });
    await env.services.comments.create(bea, issue.id, { body: 'Tpyo' });
    const client = await connect(env, await tokenFor(env, bea, ['read', 'write']));

    const got = await client.callTool({ name: 'get_issue', arguments: { key: 'TAIL-1' } });
    expect(text(got)).toContain('--- #2 Bea,');
    const edited = await client.callTool({
      name: 'edit_comment',
      arguments: { key: 'TAIL-1', comment: 2, body: 'Typo' },
    });
    expect(text(edited)).toBe('Edited comment #2 on TAIL-1.');
    const refused = await client.callTool({
      name: 'delete_comment',
      arguments: { key: 'TAIL-1', comment: 1 },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('only your own comments');
    const missing = await client.callTool({
      name: 'delete_comment',
      arguments: { key: 'TAIL-1', comment: 3 },
    });
    expect(text(missing)).toContain('TAIL-1 has no comment #3.');
    const deleted = await client.callTool({
      name: 'delete_comment',
      arguments: { key: 'TAIL-1', comment: 2 },
    });
    expect(deleted.structuredContent).toEqual({ issueKey: 'TAIL-1', deleted: 2 });
    expect((await env.services.comments.list(owner, issue.id)).map((c) => c.body)).toEqual([
      'First',
    ]);
  });

  test('mark_notifications_read and archive_notifications change only your inbox', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const bea = await createUser(env.db, { name: 'Bea' });
    await env.services.memberships.add(owner, project.id, { email: bea.email, role: 'member' });
    for (const title of ['One', 'Two']) {
      await env.services.issues.create(owner, project.id, { title, assigneeId: bea.userId });
    }
    for (const job of await env.jobs.boss.findJobs('issue-event.fan-out')) {
      await env.services.inbox.fanOut(job.data as JobPayload<'issue-event.fan-out'>);
    }
    const client = await connect(env, await tokenFor(env, bea, ['read', 'write']));
    const one = await client.callTool({
      name: 'mark_notifications_read',
      arguments: { key: 'TAIL-1' },
    });
    expect(text(one)).toBe('Marked 1 read.');
    const unread = await client.callTool({
      name: 'list_notifications',
      arguments: { unread: true },
    });
    expect(text(unread)).toContain('TAIL-2');
    expect(text(unread)).not.toContain('TAIL-1');
    const archived = await client.callTool({
      name: 'archive_notifications',
      arguments: { key: 'TAIL-2' },
    });
    expect(text(archived)).toBe('Archived 1 entry on TAIL-2.');
    const ambiguous = await client.callTool({
      name: 'mark_notifications_read',
      arguments: { all: true, key: 'TAIL-1' },
    });
    expect(text(ambiguous)).toBe('Invalid input: Give exactly one of ids, key, or all.');
  });

  test('open_issue_in_repository adds a connected repository, and delete_issue needs the owner', async () => {
    const env = t();
    const { owner, viewer, project } = await setup(env);
    await connectGitHubRepository(env, project.id, 'acme/app');
    await env.services.issues.create(owner, project.id, { title: 'Crash', repositories: [] });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const before = await client.callTool({ name: 'get_issue', arguments: { key: 'TAIL-1' } });
    expect(text(before)).toContain('Repositories: acme/app (not opened there)');
    const opened = await client.callTool({
      name: 'open_issue_in_repository',
      arguments: { key: 'TAIL-1', repository: 'acme/app' },
    });
    expect(text(opened)).toBe('TAIL-1 repositories:\nacme/app: pending');

    const viewerClient = await connect(env, await tokenFor(env, viewer, ['read', 'write']));
    const refused = await viewerClient.callTool({
      name: 'delete_issue',
      arguments: { key: 'TAIL-1' },
    });
    expect(text(refused)).toStartWith('Not allowed: You may not delete issues');
    const deleted = await client.callTool({ name: 'delete_issue', arguments: { key: 'TAIL-1' } });
    expect(text(deleted)).toBe('Deleted TAIL-1.');
    const gone = await client.callTool({ name: 'get_issue', arguments: { key: 'TAIL-1' } });
    expect(gone.structuredContent).toMatchObject({ error: { code: 'not_found' } });
  });
});

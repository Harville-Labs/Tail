/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { UserActor } from '@tail/domain';
import type { JobPayload } from '@tail/server';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { handleMcpRequest } from './handler.ts';

const URL_ = 'http://tail.test/mcp';

async function tokenFor(env: TestDb, owner: UserActor, scopes: ('read' | 'write')[]) {
  const { token } = await env.services.apiTokens.create(owner, { name: 'mcp', scopes });
  return token;
}

async function connect(env: TestDb, token: string) {
  const transport = new StreamableHTTPClientTransport(new URL(URL_), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: (input, init) => handleMcpRequest(new Request(input, init), env.services),
  });
  const client = new Client({ name: 'tail-test', version: '0.0.0' });
  await client.connect(transport);
  return client;
}

type Result = Awaited<ReturnType<Client['callTool']>>;

function text(result: Result): string {
  const [first] = result.content as { type: string; text: string }[];
  return first?.text ?? '';
}

async function setup(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const viewer = await createUser(env.db, { name: 'Viewer' });
  const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await env.services.memberships.add(owner, project.id, { email: viewer.email, role: 'viewer' });
  await env.services.labels.create(owner, project.id, { name: 'bug' });
  return { owner, viewer, project };
}

describe.skipIf(!testDatabaseUrl)('MCP endpoint', () => {
  const t = useTestDatabase();

  test('a request without a valid token gets 401 with a Bearer challenge', async () => {
    const env = t();
    const missing = await handleMcpRequest(new Request(URL_, { method: 'POST' }), env.services);
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe('Bearer realm="tail"');
    const wrong = await handleMcpRequest(
      new Request(URL_, { method: 'POST', headers: { Authorization: 'Bearer tail_pat_nope' } }),
      env.services,
    );
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  test('GET and DELETE are refused because the server keeps no sessions', async () => {
    const env = t();
    for (const method of ['GET', 'DELETE']) {
      const response = await handleMcpRequest(new Request(URL_, { method }), env.services);
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    }
  });

  test('a write token lists every tool with matching annotations', async () => {
    const env = t();
    const { owner } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(
      tools.map((tool) => [
        tool.name,
        [tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint],
      ]),
    );
    expect(hints).toEqual({
      list_projects: [true, undefined],
      search_issues: [true, undefined],
      get_issue: [true, undefined],
      list_labels: [true, undefined],
      list_milestones: [true, undefined],
      list_cycles: [true, undefined],
      list_statuses: [true, undefined],
      list_templates: [true, undefined],
      create_issue: [false, false],
      update_issue: [false, true],
      add_comment: [false, false],
      set_parent: [false, false],
      add_relation: [false, false],
      remove_relation: [false, false],
      list_attachments: [true, undefined],
      add_attachment: [false, false],
      list_notifications: [true, undefined],
      my_issues: [true, undefined],
    });
  });

  test('set_parent, add_relation, and remove_relation change what get_issue shows', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    for (const title of ['Epic', 'Child', 'Original', 'Copy']) {
      await env.services.issues.create(owner, project.id, { title });
    }
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const parented = await client.callTool({
      name: 'set_parent',
      arguments: { key: 'TAIL-2', parent: 'TAIL-1' },
    });
    expect(text(parented)).toStartWith('TAIL-2 is now a sub-issue of TAIL-1.');
    await client.callTool({
      name: 'add_relation',
      arguments: { key: 'TAIL-1', side: 'blocked_by', other: 'TAIL-3' },
    });
    const duplicate = await client.callTool({
      name: 'add_relation',
      arguments: { key: 'TAIL-4', side: 'duplicate_of', other: 'TAIL-3' },
    });
    expect(duplicate.structuredContent).toMatchObject({ key: 'TAIL-4', duplicate_of: ['TAIL-3'] });

    const epic = await client.callTool({ name: 'get_issue', arguments: { key: 'TAIL-1' } });
    expect(text(epic)).toContain('Sub-issues (0 of 1 closed): TAIL-2 [Triage]');
    expect(text(epic)).toContain('Blocked by: TAIL-3');
    expect(epic.structuredContent).toMatchObject({
      issue: { subIssues: ['TAIL-2'], blocked: true, blocked_by: ['TAIL-3'] },
    });
    const copy = await env.services.issues.getByKey(owner, 'TAIL-4');
    expect(copy.status.category).toBe('canceled');

    await client.callTool({
      name: 'remove_relation',
      arguments: { key: 'TAIL-4', side: 'duplicate_of', other: 'TAIL-3' },
    });
    expect((await env.services.issues.getByKey(owner, 'TAIL-4')).status.name).toBe('Triage');
    const loop = await client.callTool({
      name: 'set_parent',
      arguments: { key: 'TAIL-1', parent: 'TAIL-2' },
    });
    expect(loop.isError).toBe(true);
    expect(text(loop)).toContain('loop');
  });

  test('create_issue opens the issue only in the repositories it names', async () => {
    const env = t();
    const { owner } = await setup(env);
    const project = await env.services.projects.getByKey(owner, 'TAIL');
    for (const repo of ['acme/a', 'acme/b']) {
      await env.services.integrations.create(owner, project.id, {
        provider: 'gitlab',
        repo,
        token: 'test-token',
        pushNewIssues: true,
      });
    }
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const created = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'Only B', repositories: ['acme/b'] },
    });
    expect(created.isError).toBeFalsy();
    const issue = await env.services.issues.getByKey(owner, 'TAIL-1');
    const states = await env.services.repositories.listForIssue(owner, issue.id);
    expect(states.map((r) => [r.repo, r.state])).toEqual([
      ['acme/a', 'available'],
      ['acme/b', 'pending'],
    ]);
    const refused = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'Nowhere', repositories: ['acme/zzz'] },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('acme/zzz is not a repository connected to this project');
  });

  test('create, search, update, comment, and read back an issue', async () => {
    const env = t();
    const { owner } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));

    const created = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'tail', title: 'Crash on save', labels: ['Bug'], assignee: 'me' },
    });
    expect(created.isError).toBeFalsy();
    expect(text(created)).toStartWith('Created TAIL-1.');
    expect(created.structuredContent).toMatchObject({
      issue: { key: 'TAIL-1', labels: ['bug'], assignee: 'Owner', version: 1 },
    });

    const found = await client.callTool({
      name: 'search_issues',
      arguments: { project: 'TAIL', text: 'crash', labels: ['bug'], assignee: 'me' },
    });
    expect(text(found)).toContain('TAIL-1 [Triage, task] Crash on save');

    const updated = await client.callTool({
      name: 'update_issue',
      arguments: { key: 'TAIL-1', version: 1, status: 'in progress', priority: 'high' },
    });
    expect(updated.structuredContent).toMatchObject({
      issue: { status: 'In progress', version: 2 },
    });

    await client.callTool({ name: 'add_comment', arguments: { key: 'TAIL-1', body: 'On it.' } });
    const read = await client.callTool({ name: 'get_issue', arguments: { key: 'tail-1' } });
    expect(text(read)).toContain('Status: In progress · Priority: high');
    expect(text(read)).toContain('On it.');
    expect(read.structuredContent).toMatchObject({
      issue: { comments: [{ author: 'Owner', body: 'On it.', source: 'mcp' }], source: 'mcp' },
    });
  });

  test('a base64 upload attaches once a comment links its Markdown', async () => {
    const env = t();
    const { owner } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    await client.callTool({ name: 'create_issue', arguments: { project: 'TAIL', title: 'Logs' } });
    const uploaded = await client.callTool({
      name: 'add_attachment',
      arguments: {
        project: 'TAIL',
        filename: 'crash.log',
        contentBase64: Buffer.from('panic: nil map\n').toString('base64'),
      },
    });
    expect(uploaded.isError).toBeFalsy();
    const { markdown } = uploaded.structuredContent as { markdown: string };
    expect(markdown).toMatch(/^\[crash\.log\]\(\/attachments\/[0-9a-f-]+\/crash\.log\)$/);
    await client.callTool({ name: 'add_comment', arguments: { key: 'TAIL-1', body: markdown } });
    const listed = await client.callTool({
      name: 'list_attachments',
      arguments: { key: 'TAIL-1' },
    });
    expect(text(listed)).toStartWith('crash.log (file, 15 bytes): /attachments/');
    const refused = await client.callTool({
      name: 'add_attachment',
      arguments: { project: 'TAIL', filename: 'x.exe', contentBase64: 'TVqQAAMAAAAEAAAA' },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('This file is none of those.');
  });

  test('list_templates shows each template, and create_issue fills from one by name', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const [bug] = await env.services.labels.list(owner, project.id);
    await env.services.templates.create(owner, project.id, {
      name: 'Bug report',
      description: 'Something is broken',
      titlePrefix: '[Bug] ',
      body: '## Steps',
      type: 'bug',
      labelIds: bug ? [bug.id] : [],
      status: 'Backlog',
    });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const listed = await client.callTool({
      name: 'list_templates',
      arguments: { project: 'TAIL' },
    });
    expect(text(listed)).toBe(
      'TAIL issue templates:\nBug report: Something is broken (title prefix "[Bug] "; type bug; labels bug; status Backlog)',
    );
    const created = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: '[Bug] Crash', template: 'bug report', priority: 'low' },
    });
    expect(created.isError).toBeFalsy();
    const issue = await env.services.issues.getByKey(owner, 'TAIL-1');
    expect(issue).toMatchObject({ body: '## Steps', type: 'bug', priority: 'low' });
    expect(issue.status.name).toBe('Backlog');
    const unknown = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'X', template: 'Nope' },
    });
    expect(text(unknown)).toBe('No template "Nope" in this project. Templates: Bug report.');
  });

  test('issues take a milestone by title, a due date, and an estimate', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await env.services.milestones.create(owner, project.id, {
      title: 'v1.0',
      dueDate: '2026-12-01',
    });
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const created = await client.callTool({
      name: 'create_issue',
      arguments: {
        project: 'TAIL',
        title: 'Ship it',
        milestone: 'v1.0',
        due_date: '2026-11-30',
        estimate: 3,
      },
    });
    expect(text(created)).toContain('Milestone: v1.0 · Due: 2026-11-30 · Estimate: 3 pts');
    const milestones = await client.callTool({
      name: 'list_milestones',
      arguments: { project: 'TAIL' },
    });
    expect(text(milestones)).toBe(
      'TAIL milestones, open first:\nv1.0 [open, due 2026-12-01] 0 of 1 issues closed, 0 pts of 3 pts',
    );
    const found = await client.callTool({
      name: 'search_issues',
      arguments: { project: 'TAIL', milestone: 'v1.0' },
    });
    expect(text(found)).toContain(
      'TAIL-1 [Triage, task] Ship it (milestone: v1.0; due: 2026-11-30; estimate: 3 pts)',
    );
    const { issue } = created.structuredContent as { issue: { version: number } };
    const cleared = await client.callTool({
      name: 'update_issue',
      arguments: { key: 'TAIL-1', version: issue.version, milestone: null, estimate: null },
    });
    expect(text(cleared)).toContain('Milestone: none · Due: 2026-11-30 · Estimate: none');
    const unknown = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'Later', milestone: 'v9' },
    });
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toBe('No milestone "v9" in this project. Milestones: v1.0.');
  });

  test('issues join the current cycle or one by number, and list_cycles shows them', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const off = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'Early', cycle: 'current' },
    });
    expect(text(off)).toBe(
      'Cycles are off in this project. A maintainer can turn them on in Settings → Cycles.',
    );
    await env.services.cycles.updateSettings(owner, project.id, { enabled: true });
    const created = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'Now', cycle: 'current', estimate: 2 },
    });
    expect(text(created)).toContain('Cycle: Cycle 1');
    const { issue } = created.structuredContent as { issue: { version: number } };
    await client.callTool({
      name: 'update_issue',
      arguments: { key: 'TAIL-1', version: issue.version, cycle: 2 },
    });
    const found = await client.callTool({
      name: 'search_issues',
      arguments: { project: 'TAIL', cycle: 2 },
    });
    expect(text(found)).toContain('TAIL-1 [Triage, task] Now (cycle: 2; estimate: 2 pts)');
    const cycles = await client.callTool({ name: 'list_cycles', arguments: { project: 'TAIL' } });
    expect(text(cycles)).toMatch(
      /^TAIL cycles, oldest first:\nCycle 1 \[.+, \d+ days? left\] 0 of 0 issues closed\nCycle 2 \[.+, upcoming\] 0 of 1 issues closed, 0 pts of 2 pts\n/,
    );
  });

  test('a stale version explains the conflict and names the current version', async () => {
    const env = t();
    const { owner } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    await client.callTool({ name: 'create_issue', arguments: { project: 'TAIL', title: 'Race' } });
    await client.callTool({
      name: 'update_issue',
      arguments: { key: 'TAIL-1', version: 1, title: 'A' },
    });
    const stale = await client.callTool({
      name: 'update_issue',
      arguments: { key: 'TAIL-1', version: 1, title: 'B' },
    });
    expect(stale.isError).toBe(true);
    expect(text(stale)).toBe(
      'TAIL-1 changed after version 1 and is now at version 2, so nothing was updated. Call get_issue to read the current values, then call update_issue again with version 2.',
    );
  });

  test('an unknown label name lists the labels that exist', async () => {
    const env = t();
    const { owner } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const result = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'x', labels: ['nope'] },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe('TAIL has no label named "nope". Labels in TAIL: bug.');
  });

  test('a viewer can read but the service refuses their writes', async () => {
    const env = t();
    const { owner, viewer, project } = await setup(env);
    await env.services.issues.create(owner, project.id, { title: 'Existing' });
    const client = await connect(env, await tokenFor(env, viewer, ['read', 'write']));
    const listed = await client.callTool({ name: 'list_projects', arguments: {} });
    expect(text(listed)).toBe('TAIL: Tail (your role: viewer)');
    const denied = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'Nope' },
    });
    expect(denied.isError).toBe(true);
    expect(text(denied)).toBe('You may not create issues in this project.');
    const comment = await client.callTool({
      name: 'add_comment',
      arguments: { key: 'TAIL-1', body: 'Nope' },
    });
    expect(text(comment)).toBe('You may not comment in this project.');
  });

  test('a read-only token sees only the read tools and cannot call a write tool', async () => {
    const env = t();
    const { owner } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read']));
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'get_issue',
      'list_attachments',
      'list_cycles',
      'list_labels',
      'list_milestones',
      'list_notifications',
      'list_projects',
      'list_statuses',
      'list_templates',
      'my_issues',
      'search_issues',
    ]);
    const refused = await client.callTool({
      name: 'create_issue',
      arguments: { project: 'TAIL', title: 'Nope' },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('Tool create_issue not found');
  });

  test('list_statuses names each status with its category, in board order', async () => {
    const env = t();
    const { owner } = await setup(env);
    const project = await env.services.projects.getByKey(owner, 'TAIL');
    await env.services.statuses.create(owner, project.id, { name: 'QA', category: 'review' });
    const client = await connect(env, await tokenFor(env, owner, ['read']));
    const result = await client.callTool({ name: 'list_statuses', arguments: { project: 'TAIL' } });
    expect(text(result)).toBe(
      'TAIL statuses, in board order: Triage (triage), Backlog (backlog), Todo (unstarted), In progress (started), In review (review), QA (review), Done (completed), Canceled (canceled)',
    );
  });

  test('a user with no access to a project gets not found', async () => {
    const env = t();
    await setup(env);
    const stranger = await createUser(env.db, { name: 'Stranger' });
    const client = await connect(env, await tokenFor(env, stranger, ['read', 'write']));
    const result = await client.callTool({ name: 'list_labels', arguments: { project: 'TAIL' } });
    expect(text(result)).toBe('Project not found.');
  });

  test('list_notifications and my_issues read the caller’s own inbox and issues', async () => {
    const env = t();
    const { owner } = await setup(env);
    const project = await env.services.projects.getByKey(owner, 'TAIL');
    const bea = await createUser(env.db, { name: 'Bea' });
    await env.services.memberships.add(owner, project.id, { email: bea.email, role: 'member' });
    const issue = await env.services.issues.create(owner, project.id, {
      title: 'Crash on save',
      assigneeId: bea.userId,
    });
    for (const job of await env.jobs.boss.findJobs('issue-event.fan-out')) {
      await env.services.inbox.fanOut(job.data as JobPayload<'issue-event.fan-out'>);
    }
    const client = await connect(env, await tokenFor(env, bea, ['read']));
    const inbox = await client.callTool({ name: 'list_notifications', arguments: {} });
    expect(text(inbox)).toContain(
      `[unread] ${issue.key} Crash on save: Owner opened the issue (assigned,`,
    );
    const mine = await client.callTool({ name: 'my_issues', arguments: { view: 'assigned' } });
    expect(text(mine)).toContain(`${issue.key} [`);
    const reported = await client.callTool({ name: 'my_issues', arguments: { view: 'reported' } });
    expect(text(reported)).toBe('No issues match.');
  });
});

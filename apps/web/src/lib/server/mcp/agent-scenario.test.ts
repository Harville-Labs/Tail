/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { JobPayload } from '@tail/server';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { connect, text, tokenFor } from './testing.ts';

type Client = Awaited<ReturnType<typeof connect>>;

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`${name} failed: ${text(result)}`);
  return result;
}

async function deliverInboxes(env: TestDb) {
  for (const job of await env.jobs.boss.findJobs('issue-event.fan-out')) {
    await env.services.inbox.fanOut(job.data as JobPayload<'issue-event.fan-out'>);
  }
}

/** A project a maintainer set up: a template, a milestone, and cycles on. */
async function preparedProject(env: TestDb) {
  const owner = await createUser(env.db, { name: 'Owner' });
  const agent = await createUser(env.db, { name: 'Agent Smith' });
  const ada = await createUser(env.db, { name: 'Ada Lovelace' });
  const project = await env.services.projects.create(owner, { key: 'REL', name: 'Release' });
  for (const user of [agent, ada]) {
    await env.services.memberships.add(owner, project.id, { email: user.email, role: 'member' });
  }
  await env.services.templates.create(owner, project.id, {
    name: 'Task',
    body: '## Done when',
    type: 'task',
    priority: 'medium',
  });
  await env.services.milestones.create(owner, project.id, { title: 'v1.0' });
  await env.services.cycles.updateSettings(owner, project.id, { enabled: true });
  return { owner, agent, ada, project };
}

describe.skipIf(!testDatabaseUrl)('an agent plans a release over MCP', () => {
  const t = useTestDatabase();

  test('a member token runs the whole plan, and a read-only token is refused every write', async () => {
    const env = t();
    const { agent, ada } = await preparedProject(env);
    const client = await connect(env, await tokenFor(env, agent, ['read', 'write']));

    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(50);

    const projects = await call(client, 'list_projects');
    expect(text(projects)).toBe('REL: Release (your role: member)');

    const epic = await call(client, 'create_issue', {
      project: 'REL',
      title: 'Ship v1',
      template: 'Task',
    });
    expect(text(epic)).toStartWith('Created REL-1.');
    for (const title of ['Write docs', 'Tag release']) {
      const sub = await call(client, 'create_issue', {
        project: 'REL',
        title,
        template: 'task',
        parent: 'REL-1',
      });
      expect(sub.structuredContent).toMatchObject({
        issue: { parent: 'REL-1', type: 'task', priority: 'medium', body: '## Done when' },
      });
    }

    const read = await call(client, 'get_issue', { key: 'REL-1' });
    const { issue } = read.structuredContent as { issue: { version: number } };
    const planned = await call(client, 'update_issue', {
      key: 'REL-1',
      version: issue.version,
      milestone: 'v1.0',
      due_date: '2027-01-31',
      estimate: 5,
      cycle: 'current',
    });
    expect(text(planned)).toContain('Milestone: v1.0 · Due: 2027-01-31 · Estimate: 5 pts');
    expect(text(planned)).toContain('Cycle: Cycle 1');

    const blocks = await call(client, 'add_relation', {
      key: 'REL-2',
      side: 'blocks',
      other: 'REL-3',
    });
    expect(blocks.structuredContent).toMatchObject({ key: 'REL-2', blocks: ['REL-3'] });

    const statuses = await call(client, 'list_statuses', { project: 'REL' });
    const { statuses: list } = statuses.structuredContent as {
      statuses: { name: string; category: string }[];
    };
    const started = list.find((s) => s.category === 'started');
    if (!started) throw new Error('REL has no started status.');
    const moved = await call(client, 'bulk_update_issues', {
      project: 'REL',
      keys: ['REL-2', 'REL-3'],
      status: started.name,
      cycle: 'current',
    });
    expect(text(moved)).toStartWith('Updated 2 issues');
    const burndown = await call(client, 'get_report', {
      project: 'REL',
      report: 'burndown',
      cycle: 'current',
    });
    expect(text(burndown)).toMatch(
      /^Cycle burndown for REL\n\nCycle 1 has \d+ days? left: 0 of 3 issues \(0%\) completed; 3 remain/,
    );
    const subIssues = await call(client, 'search_issues', { project: 'REL', hasParent: true });
    expect(text(subIssues).match(new RegExp(`\\[${started.name},`, 'g'))).toHaveLength(2);

    await call(client, 'add_comment', {
      key: 'REL-1',
      body: 'Docs are next, @AdaLovelace can you review?',
    });
    await deliverInboxes(env);
    const adaClient = await connect(env, await tokenFor(env, ada, ['read']));
    const inbox = await call(adaClient, 'list_notifications', { unread: true });
    expect(text(inbox)).toContain('REL-1 Ship v1: Agent Smith commented (mentioned,');

    const saved = await call(client, 'create_view', {
      name: 'In flight',
      project: 'REL',
      filter: { status: [started.name], cycle: 'current' },
    });
    expect(text(saved)).toContain(`status=${started.name} cycle=current`);
    const applied = await call(client, 'apply_view', { view: 'In flight', project: 'REL' });
    expect(text(applied)).toContain('REL-2');
    expect(text(applied)).toContain('REL-3');
    expect(text(applied)).not.toContain('REL-1 ');

    await call(client, 'create_issue', { project: 'REL', title: 'Tag the release' });
    const duplicate = await call(client, 'add_relation', {
      key: 'REL-4',
      side: 'duplicate_of',
      other: 'REL-3',
    });
    expect(duplicate.structuredContent).toMatchObject({ duplicate_of: ['REL-3'] });
    const closed = await call(client, 'get_issue', { key: 'REL-4' });
    expect(closed.structuredContent).toMatchObject({ issue: { status: 'Canceled' } });

    const mine = await call(client, 'list_my_issues', { view: 'reported' });
    for (const key of ['REL-1', 'REL-2', 'REL-3', 'REL-4']) expect(text(mine)).toContain(key);

    const readOnly = await connect(env, await tokenFor(env, agent, ['read']));
    const visible = new Set((await readOnly.listTools()).tools.map((tool) => tool.name));
    const writes = tools
      .filter((tool) => tool.annotations?.readOnlyHint !== true)
      .map((tool) => tool.name);
    expect(writes.length).toBeGreaterThan(30);
    for (const name of writes) {
      expect(visible.has(name)).toBe(false);
      const refused = await readOnly.callTool({ name, arguments: {} });
      expect(refused.isError).toBe(true);
    }
    const stillReads = await call(readOnly, 'get_issue', { key: 'REL-1' });
    expect(text(stillReads)).toContain('REL-1: Ship v1');
  });
});

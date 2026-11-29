/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { connect, setup, text, tokenFor } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('MCP planning and templates', () => {
  const t = useTestDatabase();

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
    expect(text(unknown)).toBe(
      'Invalid input: No template "Nope" in this project. Templates: Bug report.',
    );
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
    expect(text(unknown)).toBe(
      'Invalid input: No milestone "v9" in this project. Milestones: v1.0.',
    );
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
      'Invalid input: Cycles are off in this project. A maintainer can turn them on in Settings → Cycles.',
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

  test('a maintainer creates, closes, renames, and deletes a milestone by title', async () => {
    const env = t();
    const { owner } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const created = await client.callTool({
      name: 'create_milestone',
      arguments: { project: 'TAIL', title: 'v2', due_date: '2027-01-15' },
    });
    expect(text(created)).toBe('Created the milestone v2 (open, due 2027-01-15).');
    const closed = await client.callTool({
      name: 'update_milestone',
      arguments: { project: 'TAIL', milestone: 'v2', title: 'v2.0', state: 'closed' },
    });
    expect(text(closed)).toBe('Updated the milestone v2.0 (closed, due 2027-01-15).');
    const deleted = await client.callTool({
      name: 'delete_milestone',
      arguments: { project: 'TAIL', milestone: 'v2.0' },
    });
    expect(text(deleted)).toBe('Deleted the milestone v2.0.');
    const listed = await client.callTool({
      name: 'list_milestones',
      arguments: { project: 'TAIL' },
    });
    expect(text(listed)).toBe('TAIL has no milestones.');
  });

  test('cycle settings read for anyone, change for a maintainer, and a cycle takes a name', async () => {
    const env = t();
    const { owner, viewer } = await setup(env);
    const reader = await connect(env, await tokenFor(env, viewer, ['read']));
    const off = await reader.callTool({
      name: 'get_cycle_settings',
      arguments: { project: 'TAIL' },
    });
    expect(text(off)).toBe('TAIL cycles are off.');
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    const on = await client.callTool({
      name: 'update_cycle_settings',
      arguments: { project: 'TAIL', enabled: true, length_weeks: 1, start_weekday: 1 },
    });
    expect(text(on)).toBe(
      'TAIL cycles are on: 1 week starting Monday, 2 planned ahead, 0 cooldown days.',
    );
    const named = await client.callTool({
      name: 'update_cycle',
      arguments: { project: 'TAIL', cycle: 'current', name: 'Launch week' },
    });
    expect(text(named)).toContain('Launch week');
    const denied = await connect(env, await tokenFor(env, viewer, ['read', 'write']));
    const refused = await denied.callTool({
      name: 'update_cycle_settings',
      arguments: { project: 'TAIL', enabled: false },
    });
    expect(text(refused)).toStartWith('Not allowed: You may not manage cycles');
  });

  test('a maintainer creates, archives, reorders, and deletes templates by name', async () => {
    const env = t();
    const { owner } = await setup(env);
    const client = await connect(env, await tokenFor(env, owner, ['read', 'write']));
    for (const name of ['Bug', 'Feature']) {
      const created = await client.callTool({
        name: 'create_template',
        arguments: { project: 'TAIL', name, labels: ['bug'], status: 'Backlog', type: 'bug' },
      });
      expect(created.isError).toBeFalsy();
    }
    const moved = await client.callTool({
      name: 'update_template',
      arguments: { project: 'TAIL', template: 'feature', position: 0, type: 'feature' },
    });
    expect(text(moved)).toBe(
      'TAIL issue templates:\nFeature (type feature; labels bug; status Backlog)\nBug (type bug; labels bug; status Backlog)',
    );
    await client.callTool({
      name: 'update_template',
      arguments: { project: 'TAIL', template: 'Bug', archived: true },
    });
    const active = await client.callTool({
      name: 'list_templates',
      arguments: { project: 'TAIL' },
    });
    expect(text(active)).not.toContain('Bug (');
    const deleted = await client.callTool({
      name: 'delete_template',
      arguments: { project: 'TAIL', template: 'Bug' },
    });
    expect(text(deleted)).toBe(
      'TAIL issue templates:\nFeature (type feature; labels bug; status Backlog)',
    );
  });
});

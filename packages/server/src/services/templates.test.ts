import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { issues } from '../db/schema/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError } from './errors.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const maintainer = await createUser(db, { name: 'Maintainer' });
  const member = await createUser(db, { name: 'Member' });
  const reporter = await createUser(db, { name: 'Reporter' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  for (const [user, role] of [
    [maintainer, 'maintainer'],
    [member, 'member'],
    [reporter, 'reporter'],
  ] as const) {
    await services.memberships.add(owner, project.id, { email: user.email, role });
  }
  const bug = await services.labels.create(owner, project.id, { name: 'bug' });
  const ui = await services.labels.create(owner, project.id, { name: 'ui' });
  return { owner, maintainer, member, reporter, project, bug, ui };
}

async function templateIdOf(env: TestDb, issueId: string) {
  const [row] = await env.db
    .select({ templateId: issues.templateId })
    .from(issues)
    .where(eq(issues.id, issueId as never));
  return row?.templateId;
}

describe.skipIf(!testDatabaseUrl)('issue templates', () => {
  const t = useTestDatabase();

  test('maintainers add, edit, reorder, and archive templates; members only read them', async () => {
    const env = t();
    const { maintainer, member, project, bug } = await setup(env);
    const templates = env.services.templates;
    await expect(templates.create(member, project.id, { name: 'Bug report' })).rejects.toThrow(
      ForbiddenError,
    );
    const report = await templates.create(maintainer, project.id, {
      name: 'Bug report',
      description: 'Something is broken',
      titlePrefix: '[Bug] ',
      body: '## Steps\n',
      type: 'bug',
      priority: 'high',
      labelIds: [bug.id],
      status: 'backlog',
    });
    expect(report).toMatchObject({
      name: 'Bug report',
      titlePrefix: '[Bug] ',
      type: 'bug',
      priority: 'high',
      labelIds: [bug.id],
      position: 0,
      archived: false,
    });
    expect(report.statusId).not.toBeNull();
    const idea = await templates.create(maintainer, project.id, { name: 'Feature request' });
    expect(idea).toMatchObject({ position: 1, type: null, statusId: null, labelIds: [] });

    await expect(templates.update(member, idea.id, { name: 'Idea' })).rejects.toThrow(
      ForbiddenError,
    );
    await templates.update(maintainer, idea.id, { name: 'Idea', status: null });
    await expect(templates.reorder(member, project.id, { ids: [idea.id] })).rejects.toThrow(
      ForbiddenError,
    );
    await templates.reorder(maintainer, project.id, { ids: [idea.id] });
    expect((await templates.list(member, project.id)).map((x) => x.name)).toEqual([
      'Idea',
      'Bug report',
    ]);

    await templates.update(maintainer, idea.id, { archived: true });
    expect((await templates.list(member, project.id)).map((x) => x.name)).toEqual(['Bug report']);
    expect(
      (await templates.list(maintainer, project.id, { archived: true })).map((x) => x.name),
    ).toEqual(['Idea', 'Bug report']);
    expect(await templates.get(member, report.id)).toMatchObject({ name: 'Bug report' });
    await expect(templates.remove(member, report.id)).rejects.toThrow(ForbiddenError);
  });

  test('names are unique per project ignoring case, and labels and statuses must be its own', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const templates = env.services.templates;
    await templates.create(owner, project.id, { name: 'Bug report' });
    await expect(templates.create(owner, project.id, { name: 'bug REPORT' })).rejects.toThrow(
      ConflictError,
    );
    const other = await env.services.projects.create(owner, { key: 'OTHER', name: 'Other' });
    const foreign = await env.services.labels.create(owner, other.id, { name: 'elsewhere' });
    await expect(
      templates.create(owner, project.id, { name: 'X', labelIds: [foreign.id] }),
    ).rejects.toThrow(InvalidInputError);
    await expect(
      templates.create(owner, project.id, { name: 'Y', status: 'No such status' }),
    ).rejects.toThrow(InvalidInputError);
  });

  test('an issue made from a template takes its defaults, explicit fields win, and the template is recorded', async () => {
    const env = t();
    const { owner, member, project, bug, ui } = await setup(env);
    const template = await env.services.templates.create(owner, project.id, {
      name: 'Bug report',
      body: '## Steps\n',
      type: 'bug',
      priority: 'high',
      labelIds: [bug.id],
      status: 'backlog',
    });
    const filled = await env.services.issues.create(member, project.id, {
      title: '[Bug] Crash',
      templateId: template.id,
    });
    expect(filled).toMatchObject({
      title: '[Bug] Crash',
      body: '## Steps\n',
      type: 'bug',
      priority: 'high',
      status: { name: 'Backlog' },
    });
    expect(filled.labels.map((l) => l.name)).toEqual(['bug']);
    expect(await templateIdOf(env, filled.id)).toBe(template.id);

    const overridden = await env.services.issues.create(member, project.id, {
      title: 'Crash',
      body: 'Written by hand',
      type: 'task',
      priority: 'low',
      labelIds: [ui.id],
      status: 'Todo',
      templateId: template.id,
    });
    expect(overridden).toMatchObject({
      body: 'Written by hand',
      type: 'task',
      priority: 'low',
      status: { name: 'Todo' },
    });
    expect(overridden.labels.map((l) => l.name)).toEqual(['ui']);
  });

  test('a reporter gets the defaults a maintainer set, but may still not set triage fields', async () => {
    const env = t();
    const { owner, reporter, project, bug } = await setup(env);
    const template = await env.services.templates.create(owner, project.id, {
      name: 'Bug report',
      priority: 'high',
      labelIds: [bug.id],
    });
    const issue = await env.services.issues.create(reporter, project.id, {
      title: 'Crash',
      templateId: template.id,
    });
    expect(issue.priority).toBe('high');
    expect(issue.labels.map((l) => l.name)).toEqual(['bug']);
    await expect(
      env.services.issues.create(reporter, project.id, {
        title: 'Crash',
        priority: 'low',
        templateId: template.id,
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  test('archived templates, other projects templates, and deleted labels', async () => {
    const env = t();
    const { owner, project, bug, ui } = await setup(env);
    const template = await env.services.templates.create(owner, project.id, {
      name: 'Bug report',
      labelIds: [bug.id, ui.id],
    });
    await env.services.labels.remove(owner, project.id, ui.id);
    const issue = await env.services.issues.create(owner, project.id, {
      title: 'Crash',
      templateId: template.id,
    });
    expect(issue.labels.map((l) => l.name)).toEqual(['bug']);

    const other = await env.services.projects.create(owner, { key: 'OTHER', name: 'Other' });
    await expect(
      env.services.issues.create(owner, other.id, { title: 'X', templateId: template.id }),
    ).rejects.toThrow(InvalidInputError);
    await env.services.templates.update(owner, template.id, { archived: true });
    await expect(
      env.services.issues.create(owner, project.id, { title: 'X', templateId: template.id }),
    ).rejects.toThrow('archived');
  });

  test('deleting a template keeps its issues and clears their template', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const template = await env.services.templates.create(owner, project.id, {
      name: 'Bug report',
      body: 'Steps',
    });
    const issue = await env.services.issues.create(owner, project.id, {
      title: 'Crash',
      templateId: template.id,
    });
    await env.services.templates.remove(owner, template.id);
    expect(await templateIdOf(env, issue.id)).toBeNull();
    expect((await env.services.issues.get(owner, issue.id)).body).toBe('Steps');
  });

  test('templates are found by name ignoring case, and a wrong name lists the right ones', async () => {
    const env = t();
    const { owner, reporter, project } = await setup(env);
    await env.services.templates.create(owner, project.id, { name: 'Bug report' });
    expect(
      await env.services.templates.findByName(reporter, project.id, 'bug report'),
    ).toMatchObject({ name: 'Bug report' });
    await expect(env.services.templates.findByName(reporter, project.id, 'Nope')).rejects.toThrow(
      'Templates: Bug report.',
    );
  });
});

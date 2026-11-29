import { describe, expect, test } from 'bun:test';
import { type ProjectStatus, toWorkflow } from '@tail/domain';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError } from './errors.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const maintainer = await createUser(db, { name: 'Maintainer' });
  const member = await createUser(db, { name: 'Member' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, {
    email: maintainer.email,
    role: 'maintainer',
  });
  await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
  const named = async (name: string): Promise<ProjectStatus> => {
    const found = (await services.statuses.list(owner, project.id)).find((s) => s.name === name);
    if (!found) throw new Error(`No status ${name}.`);
    return found;
  };
  return { owner, maintainer, member, project, named };
}

describe.skipIf(!testDatabaseUrl)('statuses', () => {
  const t = useTestDatabase();

  test('a new project has one status per category in board order', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const statuses = await env.services.statuses.list(owner, project.id);
    expect(statuses.map((s) => [s.name, s.category])).toEqual([
      ['Triage', 'triage'],
      ['Backlog', 'backlog'],
      ['Todo', 'unstarted'],
      ['In progress', 'started'],
      ['In review', 'review'],
      ['Done', 'completed'],
      ['Canceled', 'canceled'],
    ]);
  });

  test('maintainers add, rename, and recolor statuses; members may not', async () => {
    const env = t();
    const { maintainer, member, project } = await setup(env);
    const s = env.services.statuses;
    await expect(s.create(member, project.id, { name: 'QA', category: 'review' })).rejects.toThrow(
      ForbiddenError,
    );
    const qa = await s.create(maintainer, project.id, {
      name: 'QA',
      category: 'review',
      color: '#AABBCC',
    });
    expect(qa).toMatchObject({ name: 'QA', category: 'review', color: '#aabbcc', position: 1 });
    const renamed = await s.update(maintainer, qa.id, { name: 'Testing', color: '#112233' });
    expect(renamed).toMatchObject({ name: 'Testing', color: '#112233', category: 'review' });
  });

  test('names are unique per project in any case', async () => {
    const env = t();
    const { owner, project, named } = await setup(env);
    const s = env.services.statuses;
    await expect(
      s.create(owner, project.id, { name: 'todo', category: 'backlog' }),
    ).rejects.toThrow(ConflictError);
    const backlog = await named('Backlog');
    await expect(s.update(owner, backlog.id, { name: 'DONE' })).rejects.toThrow(ConflictError);
    const other = await env.services.projects.create(owner, { key: 'OTHER', name: 'Other' });
    await s.create(owner, other.id, { name: 'QA', category: 'review' });
    await s.create(owner, project.id, { name: 'qa', category: 'review' });
  });

  test('reorder moves a status within its category and changes its default', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    const s = env.services.statuses;
    const qa = await s.create(owner, project.id, { name: 'QA', category: 'review' });
    const after = await s.reorder(owner, qa.id, { index: 0 });
    expect(after.filter((x) => x.category === 'review').map((x) => x.name)).toEqual([
      'QA',
      'In review',
    ]);
    expect(toWorkflow(after).defaults.review?.name).toBe('QA');
  });

  test('a status with issues is deleted only with a replacement in the same project', async () => {
    const env = t();
    const { owner, project, named } = await setup(env);
    const s = env.services.statuses;
    const qa = await s.create(owner, project.id, { name: 'QA', category: 'review' });
    const issue = await env.services.issues.create(owner, project.id, {
      title: 'Check it',
      status: 'qa',
    });
    await expect(s.remove(owner, qa.id)).rejects.toThrow(/1 issue is in QA/);
    const other = await env.services.projects.create(owner, { key: 'OTHER', name: 'Other' });
    const foreign = (await s.list(owner, other.id))[0];
    await expect(s.remove(owner, qa.id, { replacementId: foreign?.id ?? null })).rejects.toThrow(
      /same project/,
    );
    const review = await named('In review');
    await s.remove(owner, qa.id, { replacementId: review.id });
    const moved = await env.services.issues.get(owner, issue.id);
    expect(moved.status.name).toBe('In review');
    expect(moved.version).toBe(issue.version + 1);
    expect(moved.closedAt).toBeNull();
    const events = await env.services.events.list(owner, issue.id);
    expect(events.map((e) => e.kind)).toEqual(['issue.created']);
  });

  test('moving issues between open and closed on delete sets closedAt and records it', async () => {
    const env = t();
    const { owner, project, named } = await setup(env);
    const s = env.services.statuses;
    const shipped = await s.create(owner, project.id, { name: 'Shipped', category: 'completed' });
    const issue = await env.services.issues.create(owner, project.id, {
      title: 'Ship it',
      status: 'Shipped',
    });
    expect(issue.closedAt).toBeInstanceOf(Date);
    await s.remove(owner, shipped.id, { replacementId: (await named('Todo')).id });
    const reopened = await env.services.issues.get(owner, issue.id);
    expect(reopened.status.name).toBe('Todo');
    expect(reopened.closedAt).toBeNull();
    const events = await env.services.events.list(owner, issue.id);
    expect(events.at(-1)?.payload).toMatchObject({
      changes: { status: { from: { name: 'Shipped' }, to: { name: 'Todo' } } },
    });
  });

  test('the last status of a required category cannot be deleted', async () => {
    const env = t();
    const { owner, named } = await setup(env);
    const s = env.services.statuses;
    await expect(s.remove(owner, (await named('Done')).id)).rejects.toThrow(InvalidInputError);
    await expect(s.remove(owner, (await named('Done')).id)).rejects.toThrow(
      /last Completed status/,
    );
    await s.remove(owner, (await named('In review')).id);
    await s.remove(owner, (await named('In progress')).id);
  });

  test('issues take a status by id or by name and reject one from another project', async () => {
    const env = t();
    const { owner, project, named } = await setup(env);
    const byName = await env.services.issues.create(owner, project.id, {
      title: 'By name',
      status: 'in PROGRESS',
    });
    expect(byName.status).toMatchObject({ name: 'In progress', category: 'started' });
    const backlog = await named('Backlog');
    const byId = await env.services.issues.create(owner, project.id, {
      title: 'By id',
      status: backlog.id,
    });
    expect(byId.status.id).toBe(backlog.id);
    const other = await env.services.projects.create(owner, { key: 'OTHER', name: 'Other' });
    const foreign = (await env.services.statuses.list(owner, other.id))[0];
    await expect(
      env.services.issues.create(owner, project.id, { title: 'x', status: foreign?.id ?? '' }),
    ).rejects.toThrow(/No status/);
  });

  test('filters by category cover every status in it', async () => {
    const env = t();
    const { owner, project } = await setup(env);
    await env.services.statuses.create(owner, project.id, { name: 'Inbox', category: 'triage' });
    const s = env.services.issues;
    await s.create(owner, project.id, { title: 'A' });
    await s.create(owner, project.id, { title: 'B', status: 'Inbox' });
    await s.create(owner, project.id, { title: 'C', status: 'Todo' });
    const page = await s.list(owner, project.id, { category: ['triage'] });
    expect(page.issues.map((i) => i.title)).toEqual(['B', 'A']);
  });
});

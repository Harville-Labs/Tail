import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError } from './errors.ts';

describe.skipIf(!testDatabaseUrl)('comments', () => {
  const t = useTestDatabase();

  test('members comment in order, viewers read but cannot comment', async () => {
    const { db, services } = t();
    const owner = await createUser(db, { name: 'Owner' });
    const viewer = await createUser(db);
    const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    await services.memberships.add(owner, project.id, { email: viewer.email, role: 'viewer' });
    const issue = await services.issues.create(owner, project.id, { title: 'Talk' });
    const first = await services.comments.create(owner, issue.id, { body: 'One' });
    await services.comments.create(owner, issue.id, { body: 'Two' });
    expect(first.author?.name).toBe('Owner');
    expect((await services.comments.list(viewer, issue.id)).map((c) => c.body)).toEqual([
      'One',
      'Two',
    ]);
    await expect(services.comments.create(viewer, issue.id, { body: 'Hi' })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(
      services.comments.create(owner, issue.id, { body: 'x', externalAuthor: 'octocat' }),
    ).rejects.toThrow(InvalidInputError);
    const events = await services.events.list(viewer, issue.id);
    expect(events.filter((e) => e.kind === 'comment.created').length).toBe(2);
  });
});

describe.skipIf(!testDatabaseUrl)('labels', () => {
  const t = useTestDatabase();

  test('maintainers manage labels; names are unique per project', async () => {
    const { db, services } = t();
    const owner = await createUser(db);
    const member = await createUser(db);
    const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
    const bug = await services.labels.create(owner, project.id, { name: 'bug', color: '#FF0000' });
    expect(bug.color).toBe('#ff0000');
    await expect(services.labels.create(owner, project.id, { name: 'bug' })).rejects.toThrow(
      ConflictError,
    );
    await expect(services.labels.create(member, project.id, { name: 'x' })).rejects.toThrow(
      ForbiddenError,
    );
    const renamed = await services.labels.update(owner, project.id, bug.id, { name: 'defect' });
    expect(renamed.name).toBe('defect');
    const ensured = await services.labels.ensure(owner, project.id, ['defect', 'p1']);
    expect(ensured.map((l) => l.name)).toEqual(['defect', 'p1']);
    expect(ensured[0]?.id).toBe(bug.id);
    await services.labels.remove(owner, project.id, bug.id);
    expect((await services.labels.list(member, project.id)).map((l) => l.name)).toEqual(['p1']);
  });
});

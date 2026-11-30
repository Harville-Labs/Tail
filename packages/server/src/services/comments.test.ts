import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from './errors.ts';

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

describe.skipIf(!testDatabaseUrl)('editing and deleting comments', () => {
  const t = useTestDatabase();

  async function setup(env: ReturnType<typeof t>) {
    const { db, services } = env;
    const owner = await createUser(db, { name: 'Owner' });
    const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    const join = async (role: 'maintainer' | 'member' | 'reporter' | 'viewer') => {
      const user = await createUser(db, { name: role });
      await services.memberships.add(owner, project.id, { email: user.email, role });
      return user;
    };
    const issue = await services.issues.create(owner, project.id, { title: 'Talk' });
    return { owner, project, issue, join };
  }

  test('a reporter edits their own comment, which records an event and bumps its update time', async () => {
    const env = t();
    const s = await setup(env);
    const reporter = await s.join('reporter');
    const comment = await env.services.comments.create(reporter, s.issue.id, { body: 'Typo' });

    const edited = await env.services.comments.update(reporter, comment.id, { body: 'Fixed' });

    expect(edited.body).toBe('Fixed');
    expect(edited.author?.name).toBe('reporter');
    expect(edited.updatedAt.getTime()).toBeGreaterThan(comment.updatedAt.getTime());
    const events = await env.services.events.list(s.owner, s.issue.id);
    expect(events.filter((e) => e.kind === 'comment.edited')).toHaveLength(1);
  });

  test('saving the same text changes nothing and records nothing', async () => {
    const env = t();
    const s = await setup(env);
    const comment = await env.services.comments.create(s.owner, s.issue.id, { body: 'Same' });
    await env.services.comments.update(s.owner, comment.id, { body: 'Same' });
    const events = await env.services.events.list(s.owner, s.issue.id);
    expect(events.filter((e) => e.kind === 'comment.edited')).toEqual([]);
  });

  test("no one edits another person's comment, not even an owner", async () => {
    const env = t();
    const s = await setup(env);
    const member = await s.join('member');
    const comment = await env.services.comments.create(member, s.issue.id, { body: 'Mine' });
    await expect(
      env.services.comments.update(s.owner, comment.id, { body: 'Theirs now' }),
    ).rejects.toThrow(ForbiddenError);
    await expect(env.services.comments.update(member, comment.id, { body: ' ' })).rejects.toThrow(
      InvalidInputError,
    );
  });

  test('authors delete their own comments and maintainers delete anyone’s; others may not', async () => {
    const env = t();
    const s = await setup(env);
    const maintainer = await s.join('maintainer');
    const member = await s.join('member');
    const viewer = await s.join('viewer');
    const own = await env.services.comments.create(member, s.issue.id, { body: 'Own' });
    const other = await env.services.comments.create(s.owner, s.issue.id, { body: 'Other' });

    await expect(env.services.comments.remove(member, other.id)).rejects.toThrow(ForbiddenError);
    await expect(env.services.comments.remove(viewer, own.id)).rejects.toThrow(ForbiddenError);
    await env.services.comments.remove(member, own.id);
    await env.services.comments.remove(maintainer, other.id);

    expect(await env.services.comments.list(s.owner, s.issue.id)).toEqual([]);
    const events = await env.services.events.list(s.owner, s.issue.id);
    expect(events.filter((e) => e.kind === 'comment.deleted')).toHaveLength(2);
    await expect(env.services.comments.remove(s.owner, own.id)).rejects.toThrow(NotFoundError);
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

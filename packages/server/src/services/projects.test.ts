import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from './errors.ts';

describe.skipIf(!testDatabaseUrl)('projects', () => {
  const t = useTestDatabase();

  test('the creator becomes owner and sees the project', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const project = await services.projects.create(alice, { key: 'tail', name: 'Tail' });
    expect<string>(project.key).toBe('TAIL');
    expect(project.role).toBe('owner');
    expect((await services.projects.list(alice)).map((p) => String(p.key))).toEqual(['TAIL']);
    expect((await services.projects.getByKey(alice, 'tail')).id).toBe(project.id);
  });

  test('open issue counts cover only open issues in projects the user can see', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const bob = await createUser(db);
    const tail = await services.projects.create(alice, { key: 'TAIL', name: 'Tail' });
    const empty = await services.projects.create(alice, { key: 'EMPT', name: 'Empty' });
    const hidden = await services.projects.create(bob, { key: 'BOB', name: 'Bob' });
    await services.issues.create(alice, tail.id, { title: 'One' });
    const done = await services.issues.create(alice, tail.id, { title: 'Two' });
    await services.issues.update(alice, done.id, { version: done.version, status: 'Done' });
    await services.issues.create(bob, hidden.id, { title: 'Not yours' });
    expect(await services.projects.openIssueCounts(alice)).toEqual({ [tail.id]: 1, [empty.id]: 0 });
  });

  test('a duplicate key is a conflict and a bad key is invalid', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    await services.projects.create(alice, { key: 'TAIL', name: 'Tail' });
    await expect(services.projects.create(alice, { key: 'TAIL', name: 'Again' })).rejects.toThrow(
      ConflictError,
    );
    await expect(services.projects.create(alice, { key: 'T1', name: 'Bad' })).rejects.toThrow(
      InvalidInputError,
    );
  });

  test('a non-member cannot see a project, but an instance admin can', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const bob = await createUser(db);
    const admin = await createUser(db, { instanceRole: 'admin' });
    const project = await services.projects.create(alice, { key: 'TAIL', name: 'Tail' });
    expect(await services.projects.list(bob)).toEqual([]);
    await expect(services.projects.get(bob, project.id)).rejects.toThrow(NotFoundError);
    expect((await services.projects.get(admin, project.id)).role).toBe('owner');
    expect((await services.projects.list(admin)).length).toBe(1);
  });

  test('only an owner may update or archive, and archived projects leave the list', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const bob = await createUser(db);
    const project = await services.projects.create(alice, { key: 'TAIL', name: 'Tail' });
    await services.memberships.add(alice, project.id, { email: bob.email, role: 'maintainer' });
    await expect(services.projects.update(bob, project.id, { name: 'Mine' })).rejects.toThrow(
      ForbiddenError,
    );
    expect((await services.projects.update(alice, project.id, { name: 'Tail 2' })).name).toBe(
      'Tail 2',
    );
    await services.projects.archive(alice, project.id);
    expect(await services.projects.list(alice)).toEqual([]);
    expect((await services.projects.list(alice, { includeArchived: true })).length).toBe(1);
    await expect(services.issues.create(alice, project.id, { title: 'Late' })).rejects.toThrow(
      ConflictError,
    );
  });

  test('a read-only token cannot create a project', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const readOnly = { ...alice, via: 'api' as const, scopes: ['read' as const] };
    await expect(services.projects.create(readOnly, { key: 'TAIL', name: 'Tail' })).rejects.toThrow(
      ForbiddenError,
    );
  });
});

describe.skipIf(!testDatabaseUrl)('memberships', () => {
  const t = useTestDatabase();

  test('an owner adds, re-roles, and removes members', async () => {
    const { db, services } = t();
    const alice = await createUser(db, { name: 'Alice' });
    const bob = await createUser(db, { name: 'Bob' });
    const project = await services.projects.create(alice, { key: 'TAIL', name: 'Tail' });
    await services.memberships.add(alice, project.id, { email: bob.email, role: 'viewer' });
    expect((await services.projects.get(bob, project.id)).role).toBe('viewer');
    await services.memberships.changeRole(alice, project.id, bob.userId, 'member');
    const members = await services.memberships.list(bob, project.id);
    expect(members.map((m) => [m.name, m.role])).toEqual([
      ['Alice', 'owner'],
      ['Bob', 'member'],
    ]);
    await services.memberships.remove(alice, project.id, bob.userId);
    await expect(services.projects.get(bob, project.id)).rejects.toThrow(NotFoundError);
  });

  test('the last owner cannot be demoted or removed', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const project = await services.projects.create(alice, { key: 'TAIL', name: 'Tail' });
    await expect(
      services.memberships.changeRole(alice, project.id, alice.userId, 'member'),
    ).rejects.toThrow(ConflictError);
    await expect(services.memberships.remove(alice, project.id, alice.userId)).rejects.toThrow(
      ConflictError,
    );
  });

  test('adding an unknown email or an existing member fails clearly', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const project = await services.projects.create(alice, { key: 'TAIL', name: 'Tail' });
    await expect(
      services.memberships.add(alice, project.id, { email: 'nobody@example.test', role: 'viewer' }),
    ).rejects.toThrow(NotFoundError);
    await expect(
      services.memberships.add(alice, project.id, { email: alice.email, role: 'viewer' }),
    ).rejects.toThrow(ConflictError);
  });

  test('a maintainer may not manage members', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const bob = await createUser(db);
    const carol = await createUser(db);
    const project = await services.projects.create(alice, { key: 'TAIL', name: 'Tail' });
    await services.memberships.add(alice, project.id, { email: bob.email, role: 'maintainer' });
    await expect(
      services.memberships.add(bob, project.id, { email: carol.email, role: 'viewer' }),
    ).rejects.toThrow(ForbiddenError);
  });
});

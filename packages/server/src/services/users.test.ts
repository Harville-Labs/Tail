import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError } from './errors.ts';

describe.skipIf(!testDatabaseUrl)('users', () => {
  const t = useTestDatabase();

  test('an admin lists users and promotes one to admin', async () => {
    const { db, services } = t();
    const admin = await createUser(db, { name: 'Ada', instanceRole: 'admin' });
    const bob = await createUser(db, { name: 'Bob' });
    expect((await services.users.list(admin)).map((u) => u.name)).toEqual(['Ada', 'Bob']);
    const promoted = await services.users.setInstanceRole(admin, bob.userId, 'admin');
    expect(promoted.instanceRole).toBe('admin');
  });

  test('a non-admin may not list users or change roles', async () => {
    const { db, services } = t();
    const bob = await createUser(db);
    await expect(services.users.list(bob)).rejects.toThrow(ForbiddenError);
    await expect(services.users.setInstanceRole(bob, bob.userId, 'admin')).rejects.toThrow(
      ForbiddenError,
    );
  });

  test('the last admin cannot be demoted', async () => {
    const { db, services } = t();
    const admin = await createUser(db, { instanceRole: 'admin' });
    await expect(services.users.setInstanceRole(admin, admin.userId, 'user')).rejects.toThrow(
      ConflictError,
    );
  });
});

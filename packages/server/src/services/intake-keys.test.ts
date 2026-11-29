import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ForbiddenError } from './errors.ts';

describe.skipIf(!testDatabaseUrl)('intake keys', () => {
  const t = useTestDatabase();

  test('maintainers create, list, and revoke keys; a revoked key stops resolving', async () => {
    const { db, services } = t();
    const owner = await createUser(db);
    const member = await createUser(db);
    const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
    await expect(services.intakeKeys.create(member, project.id, { name: 'x' })).rejects.toThrow(
      ForbiddenError,
    );
    const key = await services.intakeKeys.create(owner, project.id, { name: 'Site' });
    expect(key.publicKey.startsWith('tail_pk_')).toBe(true);
    expect((await services.intakeKeys.list(owner, project.id)).length).toBe(1);
    expect((await services.intakeKeys.resolve(key.publicKey))?.actor.projectId).toBe(project.id);
    await services.intakeKeys.revoke(owner, project.id, key.id);
    expect(await services.intakeKeys.resolve(key.publicKey)).toBeNull();
  });

  test('origins must be https except localhost', async () => {
    const { db, services } = t();
    const owner = await createUser(db);
    const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    await expect(
      services.intakeKeys.create(owner, project.id, {
        name: 'x',
        allowedOrigins: ['http://example.com'],
      }),
    ).rejects.toThrow('https');
    const local = await services.intakeKeys.create(owner, project.id, {
      name: 'dev',
      allowedOrigins: ['http://localhost:5173'],
    });
    expect(local.allowedOrigins).toEqual(['http://localhost:5173']);
  });

  test('an origin is allowed while some active key lists it', async () => {
    const { db, services } = t();
    const owner = await createUser(db);
    const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    const key = await services.intakeKeys.create(owner, project.id, {
      name: 'Site',
      allowedOrigins: ['https://shop.example.com'],
    });
    expect(await services.intakeKeys.allowsOrigin('https://shop.example.com')).toBe(true);
    expect(await services.intakeKeys.allowsOrigin('https://evil.example.com')).toBe(false);
    await services.intakeKeys.revoke(owner, project.id, key.id);
    expect(await services.intakeKeys.allowsOrigin('https://shop.example.com')).toBe(false);
  });
});

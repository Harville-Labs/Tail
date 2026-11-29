import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { hashToken } from '../crypto.ts';
import { apiTokens } from '../db/schema/index.ts';
import { createUser, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ForbiddenError, NotFoundError } from './errors.ts';

describe.skipIf(!testDatabaseUrl)('api tokens', () => {
  const t = useTestDatabase();

  test('the plaintext is returned once, stored only as a hash, and verifies to the user', async () => {
    const { db, services } = t();
    const alice = await createUser(db, { instanceRole: 'admin' });
    const { token, record } = await services.apiTokens.create(alice, {
      name: 'laptop',
      scopes: ['read'],
    });
    expect(token.startsWith('tail_pat_')).toBe(true);
    expect(token.startsWith(record.prefix)).toBe(true);
    const [stored] = await db.select().from(apiTokens).where(eq(apiTokens.id, record.id));
    expect(stored?.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);

    const actor = await services.apiTokens.verify(token, 'mcp');
    expect(actor).toEqual({
      kind: 'user',
      userId: alice.userId,
      instanceRole: 'admin',
      via: 'mcp',
      scopes: ['read'],
    });
    expect((await services.apiTokens.list(alice))[0]?.lastUsedAt).toBeInstanceOf(Date);
    expect(await services.apiTokens.verify(`${token}x`, 'api')).toBeNull();
    expect(await services.apiTokens.verify('nonsense', 'api')).toBeNull();
  });

  test('a revoked or expired token no longer verifies', async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const { token, record } = await services.apiTokens.create(alice, { name: 'ci' });
    await services.apiTokens.revoke(alice, record.id);
    expect(await services.apiTokens.verify(token, 'api')).toBeNull();
    await expect(services.apiTokens.revoke(alice, record.id)).rejects.toThrow(NotFoundError);

    const soon = await services.apiTokens.create(alice, {
      name: 'short',
      expiresAt: new Date(Date.now() + 60_000),
    });
    await db
      .update(apiTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apiTokens.id, soon.record.id));
    expect(await services.apiTokens.verify(soon.token, 'api')).toBeNull();
  });

  test("a token cannot mint tokens, and users cannot revoke each other's", async () => {
    const { db, services } = t();
    const alice = await createUser(db);
    const bob = await createUser(db);
    const { token, record } = await services.apiTokens.create(alice, { name: 'a' });
    const viaToken = await services.apiTokens.verify(token, 'api');
    if (!viaToken) throw new Error('The token did not verify.');
    await expect(services.apiTokens.create(viaToken, { name: 'b' })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(services.apiTokens.revoke(bob, record.id)).rejects.toThrow(NotFoundError);
  });
});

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

import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { projectInvites, session } from '../db/schema/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError, RateLimitedError } from './errors.ts';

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

async function people({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Olive Owner' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const named = async (name: string) => createUser(db, { name });
  const ada = await named('Ada Lovelace');
  const adele = await named('Adele Vance');
  const alan = await named('Alan Turing');
  const grace = await named('Grace Hopper');
  return { owner, project, ada, adele, alan, grace };
}

describe.skipIf(!testDatabaseUrl)('member candidates', () => {
  const t = useTestDatabase();
  const names = (rows: { name: string }[]) => rows.map((row) => row.name);

  test('fuzzy matches leave out people already in the project', async () => {
    const env = t();
    const { owner, project, ada, grace } = await people(env);
    expect(names(await env.services.users.searchCandidates(owner, project.id, 'ada lv'))).toEqual([
      'Ada Lovelace',
      'Adele Vance',
    ]);
    await env.services.memberships.add(owner, project.id, { email: ada.email, role: 'member' });
    expect(names(await env.services.users.searchCandidates(owner, project.id, 'ADA LV'))).toEqual([
      'Adele Vance',
    ]);
    const all = await env.services.users.searchCandidates(owner, project.id, '');
    expect(names(all)).not.toContain('Olive Owner');
    expect(names(all)).not.toContain('Ada Lovelace');
    const [found] = await env.services.users.searchCandidates(owner, project.id, grace.email);
    expect(found).toEqual({
      id: grace.userId,
      name: 'Grace Hopper',
      email: grace.email,
      image: null,
      invited: false,
    });
  });

  test('an empty search lists the most recently active people first', async () => {
    const env = t();
    const { owner, project, alan, grace } = await people(env);
    const signedIn = (userId: typeof alan.userId, at: string) =>
      env.db.insert(session).values({
        userId,
        token: `token-${userId}`,
        expiresAt: new Date('2099-01-01'),
        updatedAt: new Date(at),
      });
    await signedIn(alan.userId, '2026-11-01T00:00:00Z');
    await signedIn(grace.userId, '2026-11-20T00:00:00Z');
    const listed = names(await env.services.users.searchCandidates(owner, project.id, ''));
    expect(listed.slice(0, 2)).toEqual(['Grace Hopper', 'Alan Turing']);
    expect(listed).toHaveLength(4);
  });

  test('people with a pending invite to the project are marked', async () => {
    const env = t();
    const { owner, project, ada } = await people(env);
    await env.db.insert(projectInvites).values({
      projectId: project.id,
      email: ada.email,
      role: 'member',
      tokenHash: 'pending',
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const rows = await env.services.users.searchCandidates(owner, project.id, 'lovelace');
    expect(rows.map((row) => [row.name, row.invited])).toEqual([['Ada Lovelace', true]]);
    await env.db
      .update(projectInvites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(projectInvites.email, ada.email));
    const later = await env.services.users.searchCandidates(owner, project.id, 'lovelace');
    expect(later.map((row) => row.invited)).toEqual([false]);
  });

  test('only someone who may manage members can search', async () => {
    const env = t();
    const { owner, project, ada, alan } = await people(env);
    await env.services.memberships.add(owner, project.id, { email: ada.email, role: 'maintainer' });
    await expect(env.services.users.searchCandidates(ada, project.id, 'alan')).rejects.toThrow(
      ForbiddenError,
    );
    await expect(env.services.users.searchCandidates(alan, project.id, 'ada')).rejects.toThrow(
      'Project not found.',
    );
    const readOnly = { ...owner, scopes: ['read' as const] };
    await expect(env.services.users.searchCandidates(readOnly, project.id, 'ada')).rejects.toThrow(
      ForbiddenError,
    );
  });

  test('a long search is refused and searching too fast is slowed down', async () => {
    const env = t();
    const { owner, project } = await people(env);
    await expect(
      env.services.users.searchCandidates(owner, project.id, 'x'.repeat(101)),
    ).rejects.toThrow(InvalidInputError);
    const searches = Array.from({ length: 60 }, () =>
      env.services.users.searchCandidates(owner, project.id, 'a'),
    );
    await Promise.all(searches);
    const refused = env.services.users.searchCandidates(owner, project.id, 'a');
    await expect(refused).rejects.toThrow(RateLimitedError);
  });

  test('an instance admin outside the project may search it', async () => {
    const env = t();
    const { project } = await people(env);
    const admin = await createUser(env.db, { name: 'Ida Admin', instanceRole: 'admin' });
    const rows = await env.services.users.searchCandidates(admin, project.id, 'grace');
    expect(names(rows)).toEqual(['Grace Hopper']);
  });
});

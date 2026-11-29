import { describe, expect, test } from 'bun:test';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from './errors.ts';

async function team(env: TestDb) {
  const ada = await createUser(env.db, { name: 'Ada' });
  const bea = await createUser(env.db, { name: 'Bea' });
  const vic = await createUser(env.db, { name: 'Vic' });
  const out = await createUser(env.db, { name: 'Out' });
  const shop = await env.services.projects.create(ada, { key: 'SHOP', name: 'Shop' });
  await env.services.memberships.add(ada, shop.id, { email: bea.email, role: 'member' });
  await env.services.memberships.add(ada, shop.id, { email: vic.email, role: 'viewer' });
  return { ada, bea, vic, out, shop };
}

describe.skipIf(!testDatabaseUrl)('saved views', () => {
  const t = useTestDatabase();

  test('a shared view shows for every member; a personal one only for its owner', async () => {
    const env = t();
    const { ada, bea, vic, out, shop } = await team(env);
    const shared = await env.services.views.create(bea, shop.id, {
      name: 'Urgent bugs',
      page: 'list',
      query: 'priority=urgent&type=bug',
      shared: true,
    });
    await env.services.views.create(ada, shop.id, { name: 'Mine', page: 'list', query: 'q=x' });
    const names = async (who: typeof ada) =>
      (await env.services.views.list(who, { projectId: shop.id, page: 'list' })).map((v) => v.name);
    expect(await names(ada)).toEqual(['Urgent bugs', 'Mine']);
    expect(await names(vic)).toEqual(['Urgent bugs']);
    expect(await env.services.views.list(vic, { projectId: shop.id, page: 'board' })).toEqual([]);
    await expect(names(out)).rejects.toBeInstanceOf(NotFoundError);
    const seen = await env.services.views.get(vic, shared.id);
    expect([seen.owner.name, seen.canManage]).toEqual(['Bea', false]);
  });

  test('shared views need view.manage_shared; personal views need only read access', async () => {
    const env = t();
    const { bea, vic, shop } = await team(env);
    await expect(
      env.services.views.create(vic, shop.id, { name: 'X', page: 'list', shared: true }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const mine = await env.services.views.create(vic, shop.id, { name: 'Mine', page: 'board' });
    await env.services.views.update(vic, mine.id, { name: 'Renamed', query: 'state=all' });
    await expect(env.services.views.update(vic, mine.id, { shared: true })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const shared = await env.services.views.create(bea, shop.id, {
      name: 'Team',
      page: 'list',
      shared: true,
    });
    await expect(
      env.services.views.update(vic, shared.id, { name: 'Mine now' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(env.services.views.remove(vic, shared.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(env.services.views.remove(bea, mine.id)).rejects.toBeInstanceOf(NotFoundError);
    await env.services.views.remove(vic, mine.id);
  });

  test('the query is checked against the filter parser, keeping parameters it does not know', async () => {
    const env = t();
    const { bea, shop } = await team(env);
    await expect(
      env.services.views.create(bea, shop.id, {
        name: 'Bad',
        page: 'list',
        query: 'priority=huge',
      }),
    ).rejects.toThrow('priority: "huge" is not one of none, low, medium, high, urgent.');
    const view = await env.services.views.create(bea, shop.id, {
      name: 'Later',
      page: 'list',
      query: '?sprint=next&priority=high&view=old',
    });
    expect(view.query).toBe('sprint=next&priority=high');
  });

  test('names are unique per page among the views a person sees', async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    await env.services.views.create(bea, shop.id, { name: 'Triage', page: 'list', shared: true });
    await expect(
      env.services.views.create(ada, shop.id, { name: 'triage', page: 'list' }),
    ).rejects.toBeInstanceOf(ConflictError);
    await env.services.views.create(ada, shop.id, { name: 'Triage', page: 'board' });
  });

  test('a My issues view has no project and cannot be shared', async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const view = await env.services.views.create(ada, null, {
      name: 'Urgent',
      page: 'my-issues',
      query: 'priority=urgent',
    });
    expect(view.projectId).toBeNull();
    expect(
      (await env.services.views.list(ada, { projectId: null, page: 'my-issues' })).length,
    ).toBe(1);
    expect(await env.services.views.list(bea, { projectId: null, page: 'my-issues' })).toEqual([]);
    await expect(
      env.services.views.create(ada, null, { name: 'S', page: 'my-issues', shared: true }),
    ).rejects.toBeInstanceOf(InvalidInputError);
    await expect(
      env.services.views.create(ada, shop.id, { name: 'P', page: 'my-issues' }),
    ).rejects.toBeInstanceOf(InvalidInputError);
  });

  test('a read-only token may list views but not save one', async () => {
    const env = t();
    const { ada, shop } = await team(env);
    const token = { ...ada, scopes: ['read'] as const };
    await expect(
      env.services.views.create(token, shop.id, { name: 'X', page: 'list' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await env.services.views.list(token, { projectId: shop.id, page: 'list' })).toEqual([]);
  });
});

import { describe, expect, test } from 'bun:test';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { caller, documented } from './testing.ts';
import {
  bulkUpdateIssues,
  createMyView,
  createProjectView,
  deleteView,
  getView,
  listMyViews,
  listProjectViews,
  undoBulkAction,
  updateView,
} from './view-resources.ts';
import { BulkResult, SavedView, SavedViewList } from './view-schemas.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const write = await services.apiTokens.create(owner, { name: 'cli' });
  const read = await services.apiTokens.create(owner, { name: 'ro', scopes: ['read'] });
  return { owner, project, token: write.token, readToken: read.token };
}

describe.skipIf(!testDatabaseUrl)('REST API v1 saved views and bulk edit', () => {
  const t = useTestDatabase();
  const call = caller(() => t().services);

  test('a project view round-trips through create, list, get, update, and delete', async () => {
    const { token, readToken } = await setup(t());
    const params = { key: 'TAIL' };
    const created = await call(createProjectView, {
      method: 'POST',
      token,
      params,
      body: { name: 'Urgent', page: 'board', query: 'priority=urgent&sprint=next', shared: true },
    });
    expect(created.status).toBe(201);
    const view = await documented(created, SavedView);
    expect([view.page, view.query, view.shared, view.canManage]).toEqual([
      'board',
      'priority=urgent&sprint=next',
      true,
      true,
    ]);
    const list = await call(listProjectViews, {
      token: readToken,
      params,
      path: '/api/v1?page=board',
    });
    expect((await documented(list, SavedViewList)).views.map((v) => v.name)).toEqual(['Urgent']);
    const onList = await call(listProjectViews, { token, params });
    expect((await documented(onList, SavedViewList)).views).toEqual([]);

    const patched = await call(updateView, {
      method: 'PATCH',
      token,
      params: { id: view.id },
      body: { name: 'Urgent bugs', query: 'priority=urgent&type=bug' },
    });
    expect((await documented(patched, SavedView)).name).toBe('Urgent bugs');
    const bad = await call(updateView, {
      method: 'PATCH',
      token,
      params: { id: view.id },
      body: { query: 'type=bogus' },
    });
    expect(bad.status).toBe(422);
    const readOnly = await call(updateView, {
      method: 'PATCH',
      token: readToken,
      params: { id: view.id },
      body: { name: 'Nope' },
    });
    expect(readOnly.status).toBe(403);

    expect(
      (await call(deleteView, { method: 'DELETE', token, params: { id: view.id } })).status,
    ).toBe(204);
    expect((await call(getView, { token, params: { id: view.id } })).status).toBe(404);
  });

  test('My issues views have no project', async () => {
    const { token } = await setup(t());
    const created = await call(createMyView, {
      method: 'POST',
      token,
      body: { name: 'Bugs', query: 'type=bug' },
    });
    expect((await documented(created, SavedView)).projectId).toBeNull();
    const list = await documented(await call(listMyViews, { token }), SavedViewList);
    expect(list.views.map((v) => [v.name, v.page])).toEqual([['Bugs', 'my-issues']]);
  });

  test('bulk update by ids or query, a dry run, and undo', async () => {
    const env = t();
    const { token, owner, project } = await setup(env);
    const made = [];
    for (const title of ['One', 'Two', 'Three']) {
      made.push(await env.services.issues.create(owner, project.id, { title, priority: 'low' }));
    }
    const params = { key: 'TAIL' };
    const preview = await documented(
      await call(bulkUpdateIssues, {
        method: 'POST',
        token,
        params,
        body: { query: 'priority=low', changes: { status: 'Done' }, dryRun: true },
      }),
      BulkResult,
    );
    expect([preview.dryRun, preview.changed, preview.bulkActionId]).toEqual([true, 3, null]);

    const done = await documented(
      await call(bulkUpdateIssues, {
        method: 'POST',
        token,
        params,
        body: { ids: made.slice(0, 2).map((i) => i.id), changes: { status: 'Done' } },
      }),
      BulkResult,
    );
    expect(done.message).toBe('Moved 2 issues to Done');
    expect(done.results.map((r) => r.key)).toEqual(['TAIL-1', 'TAIL-2']);

    const both = await call(bulkUpdateIssues, {
      method: 'POST',
      token,
      params,
      body: { ids: [made[0]?.id], query: 'q=x', changes: { status: 'Done' } },
    });
    expect(both.status).toBe(422);

    const undone = await documented(
      await call(undoBulkAction, {
        method: 'POST',
        token,
        params: { id: done.bulkActionId ?? '' },
      }),
      BulkResult,
    );
    expect(undone.message).toBe('Undid the change on 2 issues');
    const again = await call(undoBulkAction, {
      method: 'POST',
      token,
      params: { id: done.bulkActionId ?? '' },
    });
    expect(again.status).toBe(409);
  });
});

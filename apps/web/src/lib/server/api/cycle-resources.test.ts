import { describe, expect, test } from 'bun:test';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { Cycle, CycleList, CycleSettings } from './cycle-schemas.ts';
import {
  createIssue,
  getCycle,
  getCycleSettings,
  listCycles,
  listIssues,
  updateCycle,
  updateCycleSettings,
  updateIssue,
} from './resources.ts';
import { Issue, IssuePage } from './schemas.ts';
import { caller, documented } from './testing.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const outsider = await createUser(db, { name: 'Outsider' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const write = await services.apiTokens.create(owner, { name: 'cli' });
  const read = await services.apiTokens.create(owner, { name: 'ro', scopes: ['read'] });
  const other = await services.apiTokens.create(outsider, { name: 'cli' });
  return { owner, project, token: write.token, readOnly: read.token, outsider: other.token };
}

describe.skipIf(!testDatabaseUrl)('REST API v1 cycles', () => {
  const t = useTestDatabase();
  const call = caller(() => t().services);
  const tail = { key: 'TAIL' };

  test('cycles turn on, list with progress, and issues join one by current or number', async () => {
    const { token } = await setup(t());
    const settings = { token, params: tail };
    expect((await documented(await call(getCycleSettings, settings), CycleSettings)).enabled).toBe(
      false,
    );
    const on = await call(updateCycleSettings, {
      ...settings,
      method: 'PATCH',
      body: { enabled: true, lengthWeeks: 1 },
    });
    expect(await documented(on, CycleSettings)).toMatchObject({ enabled: true, lengthWeeks: 1 });
    const list = await documented(await call(listCycles, settings), CycleList);
    expect(list.cycles.map((c) => `${c.number}:${c.state}`)).toEqual([
      '1:current',
      '2:upcoming',
      '3:upcoming',
    ]);

    const post = (title: string, cycle: unknown) =>
      call(createIssue, { method: 'POST', token, params: tail, body: { title, cycle } });
    const now = await documented(await post('Now', 'current'), Issue);
    expect(now.cycle?.number).toBe(1);
    expect((await post('Never', 'next')).status).toBe(422);
    const moved = await call(updateIssue, {
      method: 'PATCH',
      token,
      params: { key: now.key },
      body: { version: now.version, cycle: 2 },
    });
    expect((await documented(moved, Issue)).cycle?.number).toBe(2);
    const page = (query: string) =>
      call(listIssues, { token, params: tail, path: `/api/v1/projects/TAIL/issues${query}` });
    const titles = async (query: string) =>
      (await documented(await page(query), IssuePage)).issues.map((i) => i.title);
    expect(await titles('?cycle=2')).toEqual(['Now']);
    expect(await titles('?cycle=current')).toEqual([]);
    expect(await titles('?cycle=none')).toEqual([]);

    const second = list.cycles[1];
    if (!second) throw new Error('no cycle 2');
    const one = { token, params: { id: second.id } };
    const fetched = await documented(await call(getCycle, one), Cycle);
    expect(fetched.progress).toMatchObject({ total: 1, byCategory: { triage: { issues: 1 } } });
    const named = await call(updateCycle, { ...one, method: 'PATCH', body: { name: 'Launch' } });
    expect((await documented(named, Cycle)).name).toBe('Launch');
    expect((await call(getCycle, { token, params: { id: 'nope' } })).status).toBe(404);
  });
});

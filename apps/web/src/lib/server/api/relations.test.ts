import { describe, expect, test } from 'bun:test';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { IssueDetail, Relations } from './relation-schemas.ts';
import { addRelation, getIssue, removeRelation, setParent } from './resources.ts';
import { Issue } from './schemas.ts';
import { caller, documented } from './testing.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  const write = await services.apiTokens.create(owner, { name: 'cli' });
  return { owner, project, token: write.token };
}

describe.skipIf(!testDatabaseUrl)('REST API v1 parents and relations', () => {
  const t = useTestDatabase();
  const call = caller(() => t().services);

  test('a parent and relations round-trip through set, get, add, and remove', async () => {
    const { token, owner, project } = await setup(t());
    const { services } = t();
    for (const title of ['Epic', 'Child', 'Original', 'Copy']) {
      await services.issues.create(owner, project.id, { title });
    }
    const parented = await call(setParent, {
      method: 'PUT',
      token,
      params: { key: 'TAIL-2' },
      body: { parent: 'TAIL-1' },
    });
    expect((await documented(parented, Issue)).parent?.key).toBe('TAIL-1');

    const blocked = await call(addRelation, {
      method: 'POST',
      token,
      params: { key: 'TAIL-1' },
      body: { side: 'blocked_by', issue: 'TAIL-3' },
    });
    expect((await documented(blocked, Relations)).related.blocked_by.map((i) => i.key)).toEqual([
      'TAIL-3',
    ]);
    await call(addRelation, {
      method: 'POST',
      token,
      params: { key: 'TAIL-4' },
      body: { side: 'duplicate_of', issue: 'TAIL-3' },
    });

    const epic = await documented(
      await call(getIssue, { token, params: { key: 'TAIL-1' } }),
      IssueDetail,
    );
    expect(epic.children.map((i) => i.key)).toEqual(['TAIL-2']);
    expect([epic.subIssues, epic.blocked, epic.hiddenRelated]).toEqual([
      { closed: 0, total: 1 },
      true,
      0,
    ]);
    const copy = await documented(
      await call(getIssue, { token, params: { key: 'TAIL-4' } }),
      IssueDetail,
    );
    expect([copy.status.category, copy.related.duplicate_of[0]?.key]).toEqual([
      'canceled',
      'TAIL-3',
    ]);

    const removed = await call(removeRelation, {
      method: 'DELETE',
      token,
      params: { key: 'TAIL-4', side: 'duplicate_of', other: 'TAIL-3' },
    });
    expect(removed.status).toBe(204);
    const reopened = await documented(
      await call(getIssue, { token, params: { key: 'TAIL-4' } }),
      IssueDetail,
    );
    expect([reopened.status.name, reopened.related.duplicate_of]).toEqual(['Triage', []]);

    const loop = await call(setParent, {
      method: 'PUT',
      token,
      params: { key: 'TAIL-1' },
      body: { parent: 'TAIL-2' },
    });
    expect(loop.status).toBe(422);
  });
});

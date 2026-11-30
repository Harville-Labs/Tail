import { describe, expect, test } from 'bun:test';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { MemberCandidateList } from './member-schemas.ts';
import { listMemberCandidates } from './resources.ts';
import { ErrorBody } from './schemas.ts';
import { caller, documented } from './testing.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Olive Owner' });
  const member = await createUser(db, { name: 'Mo Member' });
  await createUser(db, { name: 'Ada Lovelace' });
  await createUser(db, { name: 'Alan Turing' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
  const token = (await services.apiTokens.create(owner, { name: 'cli' })).token;
  const memberToken = (await services.apiTokens.create(member, { name: 'cli' })).token;
  return { token, memberToken };
}

describe.skipIf(!testDatabaseUrl)('REST API v1 member candidates', () => {
  const t = useTestDatabase();
  const call = caller(() => t().services);
  const params = { key: 'TAIL' };
  const path = (q: string) => `/api/v1/projects/TAIL/member-candidates?q=${encodeURIComponent(q)}`;

  test('an owner searches people who are not members yet', async () => {
    const { token } = await setup(t());
    const found = await documented(
      await call(listMemberCandidates, { token, params, path: path('ada lv') }),
      MemberCandidateList,
    );
    expect(found.candidates.map((c) => [c.name, c.invited])).toEqual([['Ada Lovelace', false]]);
    const everyone = await documented(
      await call(listMemberCandidates, {
        token,
        params,
        path: '/api/v1/projects/TAIL/member-candidates',
      }),
      MemberCandidateList,
    );
    expect(everyone.candidates.map((c) => c.name).sort()).toEqual(['Ada Lovelace', 'Alan Turing']);
  });

  test('a member may not search, and a long search is invalid', async () => {
    const { token, memberToken } = await setup(t());
    const refused = await call(listMemberCandidates, {
      token: memberToken,
      params,
      path: path('ada'),
    });
    expect(refused.status).toBe(403);
    expect(ErrorBody.parse(await refused.json()).error.code).toBe('forbidden');
    const long = await call(listMemberCandidates, { token, params, path: path('x'.repeat(101)) });
    expect(long.status).toBe(422);
  });

  test('searching too fast answers 429 with Retry-After', async () => {
    const { token } = await setup(t());
    for (let i = 0; i < 60; i++) {
      expect((await call(listMemberCandidates, { token, params, path: path('a') })).status).toBe(
        200,
      );
    }
    const limited = await call(listMemberCandidates, { token, params, path: path('a') });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

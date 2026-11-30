import { describe, expect, test } from 'bun:test';
import {
  connectGitHubRepository,
  createUser,
  testDatabaseUrl,
  useTestDatabase,
} from '@tail/server/testing';
import { listMyAccounts } from './account-resources.ts';
import { LinkedAccountList } from './account-schemas.ts';
import { caller, documented } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('REST API v1 linked accounts', () => {
  const t = useTestDatabase();
  const call = caller(() => t().services);

  test('a read token lists only its own linked accounts', async () => {
    const env = t();
    const admin = await createUser(env.db, { instanceRole: 'admin' });
    const ada = await createUser(env.db, { name: 'Ada' });
    const other = await createUser(env.db, { name: 'Other' });
    const project = await env.services.projects.create(admin, { key: 'TAIL', name: 'Tail' });
    await connectGitHubRepository(env, project.id, 'acme/app');
    const { token } = await env.services.apiTokens.create(ada, { name: 'ro', scopes: ['read'] });
    expect(
      (await documented(await call(listMyAccounts, { token }), LinkedAccountList)).accounts,
    ).toEqual([]);

    for (const [user, login] of [
      [ada, 'ada-gh'],
      [other, 'other-gh'],
    ] as const) {
      await env.services.accountLinks.setByAdmin(admin, {
        userId: user.userId,
        provider: 'github',
        baseUrl: 'https://api.github.com',
        login,
      });
    }
    const listed = await documented(await call(listMyAccounts, { token }), LinkedAccountList);
    expect(listed.accounts).toMatchObject([
      {
        provider: 'github',
        baseUrl: 'https://api.github.com',
        webUrl: 'https://github.com',
        login: 'ada-gh',
        verifiedVia: 'admin',
      },
    ]);
  });

  test('without a token it is refused', async () => {
    expect((await call(listMyAccounts, {})).status).toBe(401);
  });
});

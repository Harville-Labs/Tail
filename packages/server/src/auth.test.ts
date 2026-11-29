import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { actorForSession, CLIENT_ADDRESS_HEADER, createAuth } from './auth.ts';
import { loadConfig } from './config.ts';
import { connect } from './db/client.ts';
import { rateLimit, user } from './db/schema/index.ts';
import { testDatabaseUrl, useTestDatabase } from './testing.ts';

describe.skipIf(!testDatabaseUrl)('auth', () => {
  const t = useTestDatabase();

  test('the first user to sign up becomes instance admin and later users do not', async () => {
    const { db } = t();
    const auth = createAuth({ config: loadConfig({}), db });
    const first = await auth.api.signUpEmail({
      body: { email: 'first@example.test', password: 'correct horse', name: 'First' },
      returnHeaders: true,
    });
    await auth.api.signUpEmail({
      body: { email: 'second@example.test', password: 'correct horse', name: 'Second' },
    });
    const cookie = first.headers.get('set-cookie')?.split(';')[0] ?? '';
    const session = await actorForSession(auth, db, new Headers({ cookie }));
    expect(session?.actor).toMatchObject({ kind: 'user', instanceRole: 'admin', via: 'web' });

    const signIn = await auth.api.signInEmail({
      body: { email: 'second@example.test', password: 'correct horse' },
      returnHeaders: true,
    });
    const second = await actorForSession(
      auth,
      db,
      new Headers({ cookie: signIn.headers.get('set-cookie')?.split(';')[0] ?? '' }),
    );
    expect(second?.actor.instanceRole).toBe('user');
    expect(second?.name).toBe('Second');
  });

  test('a sign-up cannot choose its own instance role', async () => {
    const { db } = t();
    const auth = createAuth({ config: loadConfig({}), db });
    await auth.api.signUpEmail({
      body: { email: 'a@example.test', password: 'correct horse', name: 'A' },
    });
    const body = { email: 'b@example.test', password: 'correct horse', name: 'B' };
    await auth.api
      .signUpEmail({ body: Object.assign({ instanceRole: 'admin' }, body) })
      .catch(() => undefined);
    const [b] = await db.select().from(user).where(eq(user.email, body.email));
    expect(b?.instanceRole ?? 'user').toBe('user');
  });

  test('reads the client address only from the header the web hook stamps', async () => {
    const { db } = t();
    const headersFor = async (env: Record<string, string>) =>
      (await createAuth({ config: loadConfig(env), db }).$context).options.advanced?.ipAddress
        ?.ipAddressHeaders;
    expect(await headersFor({})).toEqual([CLIENT_ADDRESS_HEADER]);
    expect(await headersFor({ TAIL_TRUSTED_PROXY_HEADER: 'X-Real-IP' })).toEqual([
      CLIENT_ADDRESS_HEADER,
    ]);
  });

  test('sign-in attempts from one address share a budget across web replicas', async () => {
    if (!testDatabaseUrl) return;
    const other = connect(testDatabaseUrl, { max: 2 });
    try {
      const config = loadConfig({});
      const replicas = [createAuth({ config, db: t().db }), createAuth({ config, db: other.db })];
      const statuses = [];
      for (let i = 0; i < 5; i += 1) {
        const response = await replicas[i % 2]?.handler(
          new Request(`${config.origin}/api/auth/sign-in/email`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: config.origin,
              [CLIENT_ADDRESS_HEADER]: '203.0.113.7',
            },
            body: JSON.stringify({ email: 'nobody@example.test', password: 'wrong password' }),
          }),
        );
        statuses.push(response?.status);
      }
      expect(statuses).toEqual([401, 401, 401, 429, 429]);
      const counters = await t().db.select().from(rateLimit);
      expect(counters).toEqual([
        expect.objectContaining({ key: expect.stringContaining('203.0.113.7'), count: 3 }),
      ]);
    } finally {
      await other.close();
    }
  });

  test('an allowed-domain list refuses new accounts from other domains', async () => {
    const { db } = t();
    const auth = createAuth({
      config: loadConfig({ AUTH_ALLOWED_EMAIL_DOMAINS: 'example.test' }),
      db,
    });
    await auth.api.signUpEmail({
      body: { email: 'in@example.test', password: 'correct horse', name: 'In' },
    });
    await expect(
      auth.api.signUpEmail({
        body: { email: 'out@elsewhere.test', password: 'correct horse', name: 'Out' },
      }),
    ).rejects.toThrow('approved email domains');
    const emails = (await db.select({ email: user.email }).from(user)).map((row) => row.email);
    expect(emails).toEqual(['in@example.test']);
  });
});

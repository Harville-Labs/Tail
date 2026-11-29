import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { actorForSession, createAuth } from './auth.ts';
import { loadConfig } from './config.ts';
import { user } from './db/schema/index.ts';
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

  test('reads the client address from the trusted proxy header when one is set', async () => {
    const { db } = t();
    const headersFor = async (env: Record<string, string>) =>
      (await createAuth({ config: loadConfig(env), db }).$context).options.advanced?.ipAddress
        ?.ipAddressHeaders;
    expect(await headersFor({})).toBeUndefined();
    expect(await headersFor({ TAIL_TRUSTED_PROXY_HEADER: 'X-Real-IP' })).toEqual(['x-real-ip']);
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

import { type UserActor, UserId } from '@tail/domain';
import { type BetterAuthPlugin, betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { eq } from 'drizzle-orm';
import type { Config } from './config.ts';
import { deriveKey } from './crypto.ts';
import type { Database } from './db/client.ts';
import { account, session, user, verification } from './db/schema/index.ts';
import { promoteFirstUser } from './services/users.ts';

export function createAuth(options: {
  config: Config;
  db: Database;
  plugins?: BetterAuthPlugin[];
}) {
  const { config, db } = options;
  return betterAuth({
    appName: 'Tail',
    baseURL: config.origin,
    secret: deriveKey(config.secretKey, 'auth').toString('hex'),
    trustedOrigins: [config.origin],
    telemetry: { enabled: false },
    plugins: options.plugins ?? [],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user, session, account, verification },
    }),
    advanced: {
      database: { generateId: false },
      ...(config.trustedProxyHeader && {
        ipAddress: { ipAddressHeaders: [config.trustedProxyHeader] },
      }),
    },
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    user: {
      additionalFields: {
        instanceRole: { type: 'string', required: false, defaultValue: 'user', input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async () => {
            await promoteFirstUser(db);
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Builds the actor for a browser session, reading the role from the database, not the cookie. */
export async function actorForSession(
  auth: Auth,
  db: Database,
  headers: Headers,
): Promise<{ actor: UserActor; name: string; email: string } | null> {
  const current = await auth.api.getSession({ headers });
  if (!current) return null;
  const userId = UserId.safeParse(current.user.id);
  if (!userId.success) return null;
  const [row] = await db
    .select({ id: user.id, name: user.name, email: user.email, instanceRole: user.instanceRole })
    .from(user)
    .where(eq(user.id, userId.data));
  if (!row) return null;
  return {
    actor: {
      kind: 'user',
      userId: row.id,
      instanceRole: row.instanceRole,
      via: 'web',
      scopes: ['read', 'write'],
    },
    name: row.name,
    email: row.email,
  };
}

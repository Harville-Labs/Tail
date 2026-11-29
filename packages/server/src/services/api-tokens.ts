import { type Actor, ApiScope, ApiTokenId, type UserActor, UserId } from '@tail/domain';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { API_TOKEN_PREFIX } from '../auth.ts';
import { apiKeys, user } from '../db/schema/index.ts';
import { requireUser, type ServiceContext } from './context.ts';
import { ForbiddenError, InvalidInputError, NotFoundError, parseInput } from './errors.ts';

export { API_TOKEN_PREFIX };

export const CreateApiTokenInput = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z.array(ApiScope).min(1).default(['read', 'write']),
  expiresAt: z.coerce.date().nullable().default(null),
});

export type ApiTokenView = {
  id: ApiTokenId;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

const Permissions = z.object({ api: z.array(ApiScope) });

function scopesOf(permissions: unknown): ApiScope[] {
  const raw = typeof permissions === 'string' ? JSON.parse(permissions) : permissions;
  return Permissions.safeParse(raw).data?.api ?? [];
}

function toView(row: typeof apiKeys.$inferSelect): ApiTokenView {
  return {
    id: row.id,
    name: row.name ?? '',
    prefix: row.start ?? API_TOKEN_PREFIX,
    scopes: scopesOf(row.permissions),
    lastUsedAt: row.lastRequest,
    expiresAt: row.expiresAt,
    revokedAt: row.enabled ? null : row.updatedAt,
    createdAt: row.createdAt,
  };
}

/** Personal API tokens, stored and checked by better-auth's API key plugin. */
export function apiTokenService(ctx: ServiceContext) {
  const { db, auth } = ctx;

  return {
    /** Creates a token. The plaintext is returned here once and never stored. */
    async create(
      actor: Actor,
      input: z.input<typeof CreateApiTokenInput>,
    ): Promise<{ token: string; record: ApiTokenView }> {
      const owner = requireUser(actor, 'create an API token');
      if (owner.via !== 'web') {
        throw new ForbiddenError(
          'API tokens can only be created from a signed-in browser session.',
        );
      }
      const data = parseInput(CreateApiTokenInput, input);
      const expiresIn = data.expiresAt
        ? Math.floor((data.expiresAt.getTime() - Date.now()) / 1000)
        : undefined;
      if (expiresIn !== undefined && expiresIn <= 0) {
        throw new InvalidInputError('expiresAt must be in the future.');
      }
      const created = await auth.api.createApiKey({
        body: {
          userId: owner.userId,
          name: data.name,
          permissions: { api: [...new Set(data.scopes)] },
          ...(expiresIn !== undefined && { expiresIn }),
        },
      });
      const [row] = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.id, ApiTokenId.parse(created.id)));
      if (!row) throw new Error('The API key plugin returned a key that is not in api_keys.');
      return { token: created.key, record: toView(row) };
    },

    async list(actor: Actor): Promise<ApiTokenView[]> {
      const owner = requireUser(actor, 'list API tokens');
      const rows = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.referenceId, owner.userId))
        .orderBy(desc(apiKeys.createdAt));
      return rows.map(toView);
    },

    async revoke(actor: Actor, tokenId: ApiTokenId): Promise<void> {
      const owner = requireUser(actor, 'revoke an API token');
      const mine =
        owner.instanceRole === 'admin' ? undefined : eq(apiKeys.referenceId, owner.userId);
      const [row] = await db
        .select({ id: apiKeys.id, referenceId: apiKeys.referenceId })
        .from(apiKeys)
        .where(and(eq(apiKeys.id, tokenId), eq(apiKeys.enabled, true), mine));
      if (!row) throw new NotFoundError('API token not found or already revoked.');
      await auth.api.updateApiKey({
        body: { keyId: row.id, userId: row.referenceId, enabled: false },
      });
    },

    /** Resolves a bearer token to the actor it acts as, or null when it is unknown, expired, or revoked. */
    async verify(token: string, via: 'api' | 'mcp'): Promise<UserActor | null> {
      if (!token.startsWith(API_TOKEN_PREFIX)) return null;
      const result = await auth.api.verifyApiKey({ body: { key: token } });
      if (!result.valid || !result.key) return null;
      const userId = UserId.parse(result.key.referenceId);
      const [row] = await db
        .select({ instanceRole: user.instanceRole })
        .from(user)
        .where(eq(user.id, userId));
      if (!row) return null;
      return {
        kind: 'user',
        userId,
        instanceRole: row.instanceRole,
        via,
        scopes: scopesOf(result.key.permissions),
      };
    },
  };
}

export type ApiTokenService = ReturnType<typeof apiTokenService>;

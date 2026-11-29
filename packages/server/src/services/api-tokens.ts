import { type Actor, ApiScope, type ApiTokenId, type UserActor } from '@tail/domain';
import { and, desc, eq, gt, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { hashToken, randomToken } from '../crypto.ts';
import { apiTokens, user } from '../db/schema/index.ts';
import { requireUser, type ServiceContext } from './context.ts';
import { ForbiddenError, InvalidInputError, NotFoundError, parseInput } from './errors.ts';

export const API_TOKEN_PREFIX = 'tail_pat_';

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

const columns = {
  id: apiTokens.id,
  name: apiTokens.name,
  prefix: apiTokens.prefix,
  scopes: apiTokens.scopes,
  lastUsedAt: apiTokens.lastUsedAt,
  expiresAt: apiTokens.expiresAt,
  revokedAt: apiTokens.revokedAt,
  createdAt: apiTokens.createdAt,
};

export function apiTokenService(ctx: ServiceContext) {
  const { db } = ctx;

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
      if (data.expiresAt && data.expiresAt <= new Date()) {
        throw new InvalidInputError('expiresAt must be in the future.');
      }
      const token = randomToken(API_TOKEN_PREFIX, 32);
      const [record] = await db
        .insert(apiTokens)
        .values({
          userId: owner.userId,
          name: data.name,
          prefix: token.slice(0, API_TOKEN_PREFIX.length + 6),
          tokenHash: hashToken(token),
          scopes: [...new Set(data.scopes)],
          expiresAt: data.expiresAt,
        })
        .returning(columns);
      if (!record) throw new Error('Inserting the API token returned no row.');
      return { token, record };
    },

    async list(actor: Actor): Promise<ApiTokenView[]> {
      const owner = requireUser(actor, 'list API tokens');
      return db
        .select(columns)
        .from(apiTokens)
        .where(eq(apiTokens.userId, owner.userId))
        .orderBy(desc(apiTokens.createdAt));
    },

    async revoke(actor: Actor, tokenId: ApiTokenId): Promise<void> {
      const owner = requireUser(actor, 'revoke an API token');
      const mine = owner.instanceRole === 'admin' ? undefined : eq(apiTokens.userId, owner.userId);
      const revoked = await db
        .update(apiTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiTokens.id, tokenId), mine, isNull(apiTokens.revokedAt)))
        .returning({ id: apiTokens.id });
      if (revoked.length === 0) throw new NotFoundError('API token not found or already revoked.');
    },

    /** Resolves a bearer token to the actor it acts as, or null when it is unknown, expired, or revoked. */
    async verify(token: string, via: 'api' | 'mcp'): Promise<UserActor | null> {
      if (!token.startsWith(API_TOKEN_PREFIX)) return null;
      const now = new Date();
      const [row] = await db
        .update(apiTokens)
        .set({ lastUsedAt: now })
        .from(user)
        .where(
          and(
            eq(apiTokens.tokenHash, hashToken(token)),
            eq(user.id, apiTokens.userId),
            isNull(apiTokens.revokedAt),
            or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
          ),
        )
        .returning({
          userId: apiTokens.userId,
          scopes: apiTokens.scopes,
          instanceRole: user.instanceRole,
        });
      if (!row) return null;
      return {
        kind: 'user',
        userId: row.userId,
        instanceRole: row.instanceRole,
        via,
        scopes: row.scopes,
      };
    },
  };
}

export type ApiTokenService = ReturnType<typeof apiTokenService>;

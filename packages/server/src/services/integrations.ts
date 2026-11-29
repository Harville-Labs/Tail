import type { Actor, IntegrationId, ProjectId } from '@tail/domain';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { randomToken } from '../crypto.ts';
import { integrations } from '../db/schema/index.ts';
import { DEFAULT_BASE_URLS, type ProviderKind } from '../providers/types.ts';
import { authorize, type ServiceContext } from './context.ts';
import { ConflictError, isUniqueViolation, NotFoundError, parseInput } from './errors.ts';

export const POLL_CRON = '*/5 * * * *';

const Token = z.string().trim().min(1).max(1000);

export const CreateIntegrationInput = z.object({
  provider: z.enum(['github', 'gitlab']),
  baseUrl: z
    .url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL' })
    .transform((url) => url.replace(/\/+$/, ''))
    .optional(),
  repo: z
    .string()
    .trim()
    .regex(/^[\w.-]+(\/[\w.-]+)+$/, 'must be a repository path like owner/name'),
  token: Token,
  pushNewIssues: z.boolean().default(false),
});

export const UpdateIntegrationInput = z.object({
  token: Token.optional(),
  pushNewIssues: z.boolean().optional(),
  status: z.enum(['active', 'paused']).optional(),
});

export type IntegrationView = {
  id: IntegrationId;
  projectId: ProjectId;
  provider: ProviderKind;
  baseUrl: string;
  repo: string;
  pushNewIssues: boolean;
  status: 'active' | 'paused' | 'error';
  lastError: string | null;
  lastPolledAt: Date | null;
  createdAt: Date;
};

const columns = {
  id: integrations.id,
  projectId: integrations.projectId,
  provider: integrations.provider,
  baseUrl: integrations.baseUrl,
  repo: integrations.repo,
  pushNewIssues: integrations.pushNewIssues,
  status: integrations.status,
  lastError: integrations.lastError,
  lastPolledAt: integrations.lastPolledAt,
  createdAt: integrations.createdAt,
};

/** Polls every integration every five minutes. Upserts, so running it again is harmless. */
export async function schedulePoll(
  jobs: Pick<ServiceContext['jobs'], 'schedule'>,
  integrationId: IntegrationId,
): Promise<void> {
  await jobs.schedule('sync.poll', POLL_CRON, { integrationId }, { key: integrationId });
}

export function integrationService(ctx: ServiceContext) {
  const { db, jobs, secrets } = ctx;

  async function authorizeIntegration(actor: Actor, integrationId: IntegrationId) {
    const [row] = await db.select().from(integrations).where(eq(integrations.id, integrationId));
    if (!row) throw new NotFoundError('Integration not found.');
    await authorize(db, actor, row.projectId, 'integration.manage');
    return row;
  }

  return {
    async list(actor: Actor, projectId: ProjectId): Promise<IntegrationView[]> {
      await authorize(db, actor, projectId, 'integration.manage');
      return db
        .select(columns)
        .from(integrations)
        .where(eq(integrations.projectId, projectId))
        .orderBy(asc(integrations.createdAt));
    },

    async get(actor: Actor, integrationId: IntegrationId): Promise<IntegrationView> {
      const row = await authorizeIntegration(actor, integrationId);
      const { tokenCiphertext: _t, webhookSecretCiphertext: _w, updatedAt: _u, ...view } = row;
      return view;
    },

    /** The secret to paste into the provider's webhook settings. */
    async webhookSecret(actor: Actor, integrationId: IntegrationId): Promise<string> {
      const row = await authorizeIntegration(actor, integrationId);
      return secrets.open(row.webhookSecretCiphertext);
    },

    async create(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof CreateIntegrationInput>,
    ): Promise<{ integration: IntegrationView; webhookSecret: string }> {
      await authorize(db, actor, projectId, 'integration.manage');
      const data = parseInput(CreateIntegrationInput, input);
      const webhookSecret = randomToken('', 32);
      try {
        const integration = await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(integrations)
            .values({
              projectId,
              provider: data.provider,
              baseUrl: data.baseUrl ?? DEFAULT_BASE_URLS[data.provider],
              repo: data.repo,
              tokenCiphertext: secrets.seal(data.token),
              webhookSecretCiphertext: secrets.seal(webhookSecret),
              pushNewIssues: data.pushNewIssues,
            })
            .returning(columns);
          if (!row) throw new Error('Inserting the integration returned no row.');
          await jobs.enqueue('sync.poll', { integrationId: row.id }, { tx });
          return row;
        });
        await schedulePoll(jobs, integration.id);
        return { integration, webhookSecret };
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(`This project is already linked to ${data.repo}.`, {
            cause: error,
          });
        }
        throw error;
      }
    },

    async update(
      actor: Actor,
      integrationId: IntegrationId,
      input: z.input<typeof UpdateIntegrationInput>,
    ): Promise<IntegrationView> {
      await authorizeIntegration(actor, integrationId);
      const data = parseInput(UpdateIntegrationInput, input);
      const resumes = data.status === 'active' || data.token !== undefined;
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(integrations)
          .set({
            ...(data.token !== undefined && { tokenCiphertext: secrets.seal(data.token) }),
            ...(data.pushNewIssues !== undefined && { pushNewIssues: data.pushNewIssues }),
            ...(data.status === 'paused' && { status: 'paused' as const }),
            ...(resumes &&
              data.status !== 'paused' && { status: 'active' as const, lastError: null }),
          })
          .where(eq(integrations.id, integrationId))
          .returning(columns);
        if (!row) throw new NotFoundError('Integration not found.');
        if (row.status === 'active' && resumes) {
          await jobs.enqueue('sync.poll', { integrationId }, { tx });
        }
        return row;
      });
    },

    async remove(actor: Actor, integrationId: IntegrationId): Promise<void> {
      await authorizeIntegration(actor, integrationId);
      await db.transaction(async (tx) => {
        await tx.delete(integrations).where(eq(integrations.id, integrationId));
        await jobs.unschedule('sync.poll', integrationId, { tx });
      });
    },
  };
}

export type IntegrationService = ReturnType<typeof integrationService>;

import {
  type Actor,
  DEGRADED_POLL_CRON,
  fullResyncCursor,
  ImportScope,
  type IntegrationId,
  POLL_CRON,
  type ProjectId,
  type WebhookHealth,
  webhookHealth,
} from '@tail/domain';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { randomToken } from '../crypto.ts';
import { integrations, type RateLimitSnapshot } from '../db/schema/index.ts';
import { DEFAULT_BASE_URLS, type ProviderKind } from '../providers/types.ts';
import { authorize, type ServiceContext } from './context.ts';
import { ConflictError, isUniqueViolation, NotFoundError, parseInput } from './errors.ts';

const Token = z.string().trim().min(1).max(1000);

export const CreateIntegrationInput = z
  .object({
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
    importScope: ImportScope.default('open'),
    importSince: z.coerce.date().optional(),
  })
  .refine((input) => input.importScope !== 'since' || input.importSince !== undefined, {
    path: ['importSince'],
    error: 'is required when importing issues updated since a date',
  });

/**
 * `status: 'active'` resumes a paused integration only. A stopped one (status `error`) restarts
 * when a new token is saved or through `resume`, so saving other settings never restarts it.
 */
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
  importScope: ImportScope;
  importSince: Date | null;
  rateLimit: RateLimitSnapshot | null;
  webhook: WebhookHealth;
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
  importScope: integrations.importScope,
  importSince: integrations.importSince,
  rateLimit: integrations.rateLimit,
  lastWebhookAt: integrations.lastWebhookAt,
  webhookMissedAt: integrations.webhookMissedAt,
  webhookProblem: integrations.webhookProblem,
  createdAt: integrations.createdAt,
};

type Row = { [K in keyof typeof columns]: (typeof integrations.$inferSelect)[K] };

function toView(row: Row): IntegrationView {
  const { lastWebhookAt, webhookMissedAt, webhookProblem, ...view } = row;
  return { ...view, webhook: webhookHealth({ lastWebhookAt, webhookMissedAt, webhookProblem }) };
}

/**
 * Polls an integration every five minutes, or every minute while its webhooks are degraded.
 * Upserts, so running it again is harmless.
 */
export async function schedulePoll(
  jobs: Pick<ServiceContext['jobs'], 'schedule'>,
  integrationId: IntegrationId,
  degraded = false,
): Promise<void> {
  const cron = degraded ? DEGRADED_POLL_CRON : POLL_CRON;
  await jobs.schedule('sync.poll', cron, { integrationId }, { key: integrationId });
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
      const rows = await db
        .select(columns)
        .from(integrations)
        .where(eq(integrations.projectId, projectId))
        .orderBy(asc(integrations.createdAt));
      return rows.map(toView);
    },

    async get(actor: Actor, integrationId: IntegrationId): Promise<IntegrationView> {
      await authorizeIntegration(actor, integrationId);
      const [row] = await db
        .select(columns)
        .from(integrations)
        .where(eq(integrations.id, integrationId));
      if (!row) throw new NotFoundError('Integration not found.');
      return toView(row);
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
              importScope: data.importScope,
              importSince: data.importScope === 'since' ? (data.importSince ?? null) : null,
            })
            .returning(columns);
          if (!row) throw new Error('Inserting the integration returned no row.');
          await jobs.enqueue('sync.poll', { integrationId: row.id }, { tx });
          return row;
        });
        await schedulePoll(jobs, integration.id);
        return { integration: toView(integration), webhookSecret };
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
      const current = await authorizeIntegration(actor, integrationId);
      const data = parseInput(UpdateIntegrationInput, input);
      const restarts = data.token !== undefined && data.status !== 'paused';
      const unpauses = data.status === 'active' && current.status === 'paused';
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(integrations)
          .set({
            ...(data.token !== undefined && { tokenCiphertext: secrets.seal(data.token) }),
            ...(data.pushNewIssues !== undefined && { pushNewIssues: data.pushNewIssues }),
            ...(data.status === 'paused' && { status: 'paused' as const }),
            ...((restarts || unpauses) && { status: 'active' as const, lastError: null }),
          })
          .where(eq(integrations.id, integrationId))
          .returning(columns);
        if (!row) throw new NotFoundError('Integration not found.');
        if (restarts || unpauses) await jobs.enqueue('sync.poll', { integrationId }, { tx });
        return toView(row);
      });
    },

    /** Restarts a stopped or paused integration with its current token. */
    async resume(actor: Actor, integrationId: IntegrationId): Promise<IntegrationView> {
      await authorizeIntegration(actor, integrationId);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(integrations)
          .set({ status: 'active', lastError: null })
          .where(eq(integrations.id, integrationId))
          .returning(columns);
        if (!row) throw new NotFoundError('Integration not found.');
        await jobs.enqueue('sync.poll', { integrationId }, { tx });
        return toView(row);
      });
    },

    /**
     * Runs the poll now. `full` walks every issue in the import scope again instead of only
     * those changed since the last poll, which re-merges every linked pair.
     */
    async resync(
      actor: Actor,
      integrationId: IntegrationId,
      options: { full: boolean },
    ): Promise<void> {
      const row = await authorizeIntegration(actor, integrationId);
      await db.transaction(async (tx) => {
        if (options.full) {
          const rule = { scope: row.importScope, since: row.importSince };
          await tx
            .update(integrations)
            .set({ pollCursor: fullResyncCursor(rule) })
            .where(eq(integrations.id, integrationId));
        }
        await jobs.enqueue(
          'sync.poll',
          { integrationId },
          { tx, singletonKey: `resync:${integrationId}` },
        );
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

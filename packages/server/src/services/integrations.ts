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
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { randomToken, type SecretBox } from '../crypto.ts';
import { integrations, type RateLimitSnapshot } from '../db/schema/index.ts';
import { type GitLabAccount, readGitLabAccount } from '../providers/gitlab-account.ts';
import {
  DEFAULT_BASE_URLS,
  type ProviderConnection,
  ProviderError,
  type ProviderKind,
  type WebhookSetup,
} from '../providers/types.ts';
import { authorize, requireAdmin, type ServiceContext } from './context.ts';
import {
  ConflictError,
  InvalidInputError,
  isUniqueViolation,
  NotFoundError,
  parseInput,
} from './errors.ts';

const Token = z.string().trim().min(1).max(1000);

const BaseUrl = z
  .url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL' })
  .transform((url) => url.replace(/\/+$/, ''));

const ImportFields = {
  pushNewIssues: z.boolean().default(false),
  importScope: ImportScope.default('open'),
  importSince: z.coerce.date().optional(),
};

const sinceNeedsDate = {
  check: (input: { importScope: ImportScope; importSince?: Date | undefined }) =>
    input.importScope !== 'since' || input.importSince !== undefined,
  params: {
    path: ['importSince'],
    error: 'is required when importing issues updated since a date',
  },
};

/** Which issues Tail imports from a repository, for GitLab tokens and GitHub App installations. */
export const ImportOptions = z
  .object(ImportFields)
  .refine(sinceNeedsDate.check, sinceNeedsDate.params);

/** A GitLab project connected with an access token. GitHub connects through the app. */
export const CreateIntegrationInput = z
  .object({
    provider: z.literal('gitlab', {
      error: 'must be gitlab. GitHub repositories connect through the Tail GitHub App.',
    }),
    baseUrl: BaseUrl.optional(),
    repo: z
      .string()
      .trim()
      .regex(/^[\w.-]+(\/[\w.-]+)+$/, 'must be a repository path like owner/name'),
    token: Token,
    ...ImportFields,
  })
  .refine(sinceNeedsDate.check, sinceNeedsDate.params);

/**
 * Forgets that the provider refused to delete issues, so the next delete tries again. A new
 * token, a resume, or new GitHub App permissions may be what lets it.
 */
export const forgetRefusedDeletes = {
  unsupportedFields: sql<string[]>`array_remove(${integrations.unsupportedFields}, 'issue.delete')`,
};

export const CheckGitLabInput = z.object({ baseUrl: BaseUrl.optional(), token: Token });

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
  /** Where the provider delivers this integration's webhooks. */
  webhookUrl: string;
  /** The GitHub App installation it syncs through; null for GitLab or once uninstalled. */
  githubInstallationId: number | null;
  createdAt: Date;
};

export const integrationColumns = {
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
  githubInstallationId: integrations.githubInstallationId,
  createdAt: integrations.createdAt,
};

const columns = integrationColumns;

type Row = { [K in keyof typeof columns]: (typeof integrations.$inferSelect)[K] };

export function integrationView(
  ctx: Pick<ServiceContext, 'providers' | 'config'>,
  row: Row,
): IntegrationView {
  const { lastWebhookAt, webhookMissedAt, webhookProblem, ...view } = row;
  return {
    ...view,
    webhook: webhookHealth({ lastWebhookAt, webhookMissedAt, webhookProblem }),
    webhookUrl: ctx.providers
      .get(row.provider)
      .webhookUrl({ origin: ctx.config.origin, integrationId: row.id }),
  };
}

/** Maps a provider failure while checking a token to a message for the person who typed it. */
function tokenProblem(error: unknown, baseUrl: string): never {
  if (!(error instanceof ProviderError)) throw error;
  if (error.kind === 'auth') {
    throw new InvalidInputError(
      `GitLab at ${baseUrl} refused the token. Check that you copied all of it, that it has not expired, and that it has the api scope.`,
    );
  }
  if (error.kind === 'unavailable' || error.kind === 'invalid' || error.kind === 'not_found') {
    throw new InvalidInputError(
      `Tail could not read GitLab at ${baseUrl}. Check the GitLab URL, and that this server can reach it.`,
    );
  }
  throw new InvalidInputError(error.message);
}

/** How an integration authenticates: its sealed GitLab token, or its GitHub App installation. */
export function connectionFor(
  secrets: SecretBox,
  integration: typeof integrations.$inferSelect,
): ProviderConnection {
  const { baseUrl, repo } = integration;
  if (integration.tokenCiphertext) {
    const token = secrets.open(integration.tokenCiphertext);
    return { baseUrl, repo, auth: { kind: 'token', token } };
  }
  return {
    baseUrl,
    repo,
    auth: { kind: 'installation', installationId: integration.githubInstallationId },
  };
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
  const toView = (row: Row) => integrationView(ctx, row);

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

    /** The secret to paste into GitLab's webhook settings; null for GitHub, which uses the app's. */
    async webhookSecret(actor: Actor, integrationId: IntegrationId): Promise<string | null> {
      const row = await authorizeIntegration(actor, integrationId);
      return row.webhookSecretCiphertext ? secrets.open(row.webhookSecretCiphertext) : null;
    },

    /**
     * Checks a GitLab token before it is saved: who it signs in as, and the projects it can
     * sync with their roles. `projectId` null is first-run setup, for instance admins.
     */
    async checkGitLab(
      actor: Actor,
      projectId: ProjectId | null,
      input: z.input<typeof CheckGitLabInput>,
    ): Promise<GitLabAccount> {
      if (projectId) await authorize(db, actor, projectId, 'integration.manage');
      else requireAdmin(actor, 'set up Tail');
      const data = parseInput(CheckGitLabInput, input);
      const baseUrl = data.baseUrl ?? DEFAULT_BASE_URLS.gitlab;
      try {
        return await readGitLabAccount({ fetch: ctx.fetch, baseUrl, token: data.token });
      } catch (error) {
        tokenProblem(error, baseUrl);
      }
    },

    /**
     * Adds Tail's webhook on the provider when the token may. A failure is returned, not
     * thrown, so the page can show the manual steps instead.
     */
    async ensureWebhook(
      actor: Actor,
      integrationId: IntegrationId,
    ): Promise<{ result: WebhookSetup } | { failed: string }> {
      const row = await authorizeIntegration(actor, integrationId);
      const provider = ctx.providers.get(row.provider);
      try {
        const result = await provider.ensureWebhook({
          connection: connectionFor(secrets, row),
          url: provider.webhookUrl({ origin: ctx.config.origin, integrationId }),
          secret: row.webhookSecretCiphertext ? secrets.open(row.webhookSecretCiphertext) : '',
        });
        return { result };
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        return {
          failed:
            error.kind === 'auth' || error.kind === 'forbidden'
              ? 'The token may not manage webhooks, which needs the Maintainer role.'
              : error.message,
        };
      }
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
      if (data.token !== undefined && current.provider !== 'gitlab') {
        throw new InvalidInputError(
          'GitHub repositories sync through the Tail GitHub App and have no token to replace.',
        );
      }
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
            ...(data.token !== undefined && forgetRefusedDeletes),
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
          .set({ status: 'active', lastError: null, ...forgetRefusedDeletes })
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

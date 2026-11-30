import type { ImportRule, IntegrationId, ProjectId, SyncActor } from '@tail/domain';
import { eq, sql } from 'drizzle-orm';
import type { Config } from '../config.ts';
import type { SecretBox } from '../crypto.ts';
import type { Database } from '../db/client.ts';
import { integrations } from '../db/schema/index.ts';
import { type Jobs, RetryLater } from '../jobs/index.ts';
import type { GitHubAppClient } from '../providers/github-app.ts';
import type { RateBudget } from '../providers/metered-fetch.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { IssueProvider, ProviderConnection } from '../providers/types.ts';
import { ProviderError } from '../providers/types.ts';
import type { Services } from '../services/index.ts';
import { connectionFor } from '../services/integrations.ts';

export type SyncDeps = {
  db: Database;
  jobs: Pick<Jobs, 'enqueue' | 'unschedule' | 'schedule'>;
  services: Services;
  secrets: SecretBox;
  providers: ProviderRegistry;
  /** The instance's GitHub App, whose secret signs deliveries to its webhook. */
  githubApp?: Pick<GitHubAppClient, 'credentials'>;
  config: Pick<Config, 'mail'>;
  /** Tail's public origin, to find the provider's webhook that points at it. */
  origin?: string;
  /** The rate-limit budget last seen for a connection, from the provider's response headers. */
  budget?: (connection: ProviderConnection) => RateBudget | null;
  now?: () => Date;
  /** How long a link may go unsynced before the poll re-reads it to catch deletions. */
  recheckLinksAfterMs?: number;
};

export type IntegrationRow = typeof integrations.$inferSelect;

/** Everything one sync run needs for one integration. */
export type SyncEnv = SyncDeps & {
  integration: IntegrationRow;
  projectId: ProjectId;
  actor: SyncActor;
  provider: IssueProvider;
  connection: ProviderConnection;
  importRule: ImportRule;
  now: () => Date;
  /** Work one run does at most once, however many issues it merges. */
  memo: { labelsSynced: boolean; assignable: Map<string, boolean> };
};

export async function loadIntegration(
  deps: SyncDeps,
  integrationId: IntegrationId,
): Promise<IntegrationRow | null> {
  const [row] = await deps.db.select().from(integrations).where(eq(integrations.id, integrationId));
  return row ?? null;
}

export function syncEnv(deps: SyncDeps, integration: IntegrationRow): SyncEnv {
  return {
    ...deps,
    integration,
    projectId: integration.projectId,
    actor: { kind: 'sync', integrationId: integration.id, projectId: integration.projectId },
    provider: deps.providers.get(integration.provider),
    connection: {
      ...connectionFor(deps.secrets, integration),
      unsupported: integration.unsupportedFields,
    },
    importRule: { scope: integration.importScope, since: integration.importSince },
    now: deps.now ?? (() => new Date()),
    memo: { labelsSynced: false, assignable: new Map() },
  };
}

/**
 * Runs `work` while holding a lock on the integration, so a webhook pull, a push, and a poll
 * never merge the same link at once, and a pull waits for a push that is creating the issue.
 */
export async function withIntegrationLock<T>(env: SyncEnv, work: () => Promise<T>): Promise<T> {
  return env.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${env.integration.id}, 0))`);
    return work();
  });
}

const RATE_LIMIT_FALLBACK_MS = 60_000;

async function saveBudget(env: SyncEnv): Promise<void> {
  const budget = env.budget?.(env.connection);
  if (!budget) return;
  await env.db
    .update(integrations)
    .set({
      rateLimit: {
        limit: budget.limit,
        remaining: budget.remaining,
        resetAt: budget.resetAt.toISOString(),
        observedAt: budget.observedAt.toISOString(),
      },
    })
    .where(eq(integrations.id, env.integration.id));
}

/**
 * Records a failure on the integration. A refused token or a missing repository stops sync
 * until someone fixes it; a rate limit queues the job again for when the provider allows; other
 * failures are rethrown so the job queue retries them with backoff. Either way the token's
 * rate-limit budget is saved for the integrations page.
 */
export async function recordingErrors(env: SyncEnv, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const kind = error instanceof ProviderError ? error.kind : null;
    const stops = kind === 'auth' || kind === 'repository_not_found';
    const at =
      kind === 'rate_limited'
        ? ((error as ProviderError).retryAfter ??
          new Date(env.now().getTime() + RATE_LIMIT_FALLBACK_MS))
        : null;
    await env.db
      .update(integrations)
      .set({
        lastError: at ? `${message} Sync continues at ${at.toISOString()}.` : message,
        ...(stops && { status: 'error' as const }),
      })
      .where(eq(integrations.id, env.integration.id));
    if (at) throw new RetryLater(at, message);
    if (!stops) throw error;
  } finally {
    await saveBudget(env);
  }
}

/**
 * Runs the poll while holding a second lock on the integration, so two polls never walk the
 * same cursor. Returns without running when another poll holds it.
 */
export async function withPollLock(env: SyncEnv, work: () => Promise<void>): Promise<void> {
  await env.db.transaction(async (tx) => {
    const [row] = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${env.integration.id}, 1)) as locked`,
    );
    if (row?.locked) await work();
  });
}

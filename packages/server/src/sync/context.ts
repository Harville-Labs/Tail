import type { IntegrationId, ProjectId, SyncActor } from '@tail/domain';
import { eq, sql } from 'drizzle-orm';
import type { SecretBox } from '../crypto.ts';
import type { Database } from '../db/client.ts';
import { integrations } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { IssueProvider, ProviderConnection } from '../providers/types.ts';
import { ProviderError } from '../providers/types.ts';
import type { Services } from '../services/index.ts';

export type SyncDeps = {
  db: Database;
  jobs: Pick<Jobs, 'enqueue' | 'unschedule'>;
  services: Services;
  secrets: SecretBox;
  providers: ProviderRegistry;
};

export type IntegrationRow = typeof integrations.$inferSelect;

/** Everything one sync run needs for one integration. */
export type SyncEnv = SyncDeps & {
  integration: IntegrationRow;
  projectId: ProjectId;
  actor: SyncActor;
  provider: IssueProvider;
  connection: ProviderConnection;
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
      baseUrl: integration.baseUrl,
      repo: integration.repo,
      token: deps.secrets.open(integration.tokenCiphertext),
    },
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

/**
 * Records a failure on the integration. A refused token stops sync until someone saves a new
 * one; other failures are rethrown so the job queue retries them.
 */
export async function recordingErrors(env: SyncEnv, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stops = error instanceof ProviderError && error.kind === 'auth';
    await env.db
      .update(integrations)
      .set({ lastError: message, ...(stops && { status: 'error' as const }) })
      .where(eq(integrations.id, env.integration.id));
    if (!stops) throw error;
  }
}

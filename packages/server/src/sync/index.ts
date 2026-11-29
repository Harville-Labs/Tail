import { IntegrationId, type IssueId } from '@tail/domain';
import { and, eq, gte } from 'drizzle-orm';
import { externalLinks, integrations, issues } from '../db/schema/index.ts';
import { ProviderError, type ProviderKind, type WebhookRequest } from '../providers/types.ts';
import {
  loadIntegration,
  recordingErrors,
  type SyncDeps,
  syncEnv,
  withIntegrationLock,
} from './context.ts';
import { pushLocalIssue, syncRemoteIssue } from './issues.ts';
import { syncPullRequest } from './pull-requests.ts';

export type { SyncDeps } from './context.ts';

export type WebhookOutcome = 'queued' | 'ignored' | 'unauthorized' | 'not_found';

const POLL_OVERLAP_MS = 60_000;
const PULL_REQUEST_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;

/** The provider-neutral two-way sync (ADR 0002). Every entry point is safe to run twice. */
export function createSync(deps: SyncDeps) {
  const { db, jobs } = deps;

  function linkedIssuesChangedSince(integrationId: IntegrationId, since: Date) {
    return db
      .select({ issueId: externalLinks.issueId, externalId: externalLinks.externalId })
      .from(externalLinks)
      .innerJoin(issues, eq(issues.id, externalLinks.issueId))
      .where(and(eq(externalLinks.integrationId, integrationId), gte(issues.updatedAt, since)));
  }

  async function activeEnv(integrationId: IntegrationId) {
    const row = await loadIntegration(deps, integrationId);
    return row?.status === 'active' ? syncEnv(deps, row) : null;
  }

  return {
    /** Checks a provider's webhook delivery and queues a pull; does no other work. */
    async receiveWebhook(input: {
      provider: ProviderKind;
      integrationId: string;
      request: WebhookRequest;
    }): Promise<WebhookOutcome> {
      const id = IntegrationId.safeParse(input.integrationId);
      const row = id.success ? await loadIntegration(deps, id.data) : null;
      if (!row || row.provider !== input.provider) return 'not_found';
      const provider = deps.providers.get(row.provider);
      const secret = deps.secrets.open(row.webhookSecretCiphertext);
      if (!provider.verifyWebhook({ request: input.request, secret })) return 'unauthorized';
      const event = provider.parseWebhook({ request: input.request });
      if (event.kind === 'ignored' || row.status !== 'active') return 'ignored';
      if (event.kind === 'pull_request') {
        await jobs.enqueue('sync.link-pull-request', {
          integrationId: row.id,
          externalId: event.externalId,
        });
        return 'queued';
      }
      const externalId = event.kind === 'issue' ? event.externalId : event.issueExternalId;
      await jobs.enqueue('sync.pull-issue', { integrationId: row.id, externalId });
      return 'queued';
    },

    async pullIssue(payload: { integrationId: IntegrationId; externalId: string }) {
      const env = await activeEnv(payload.integrationId);
      if (!env) return;
      await recordingErrors(env, () =>
        withIntegrationLock(env, async () => {
          const remote = await env.provider.getIssue({
            connection: env.connection,
            externalId: payload.externalId,
          });
          if (remote) await syncRemoteIssue(env, remote);
        }),
      );
    },

    async linkPullRequest(payload: { integrationId: IntegrationId; externalId: string }) {
      const env = await activeEnv(payload.integrationId);
      if (!env) return;
      await recordingErrors(env, () =>
        withIntegrationLock(env, async () => {
          const pr = await env.provider.getPullRequest({
            connection: env.connection,
            externalId: payload.externalId,
          });
          if (pr) await syncPullRequest(env, pr);
        }),
      );
    },

    async pushIssue(payload: { issueId: IssueId }) {
      const [issue] = await db
        .select({ projectId: issues.projectId })
        .from(issues)
        .where(eq(issues.id, payload.issueId));
      if (!issue) return;
      const rows = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.projectId, issue.projectId), eq(integrations.status, 'active')));
      for (const row of rows) {
        const env = syncEnv(deps, row);
        await recordingErrors(env, () =>
          withIntegrationLock(env, () => pushLocalIssue(env, payload.issueId)),
        );
      }
    },

    /**
     * Pulls what changed on the provider, pushes linked issues that changed in Tail, then links
     * recently updated pull requests. A token that may not read pull requests leaves issue sync
     * running and shows why on the integration.
     */
    async poll(payload: { integrationId: IntegrationId }) {
      const row = await loadIntegration(deps, payload.integrationId);
      if (!row) {
        await jobs.unschedule('sync.poll', payload.integrationId);
        return;
      }
      if (row.status !== 'active') return;
      const env = syncEnv(deps, row);
      const startedAt = new Date();
      const since = row.lastPolledAt
        ? new Date(row.lastPolledAt.getTime() - POLL_OVERLAP_MS)
        : null;
      await recordingErrors(env, async () => {
        const merged = new Set<string>();
        for await (const remote of env.provider.listIssuesUpdatedSince({
          connection: env.connection,
          since,
        })) {
          await withIntegrationLock(env, () => syncRemoteIssue(env, remote));
          merged.add(remote.externalId);
        }
        for (const link of since ? await linkedIssuesChangedSince(row.id, since) : []) {
          if (link.issueId && !merged.has(link.externalId)) {
            const issueId = link.issueId;
            await withIntegrationLock(env, () => pushLocalIssue(env, issueId));
          }
        }
        const pullRequestsSince = since ?? new Date(startedAt.getTime() - PULL_REQUEST_LOOKBACK_MS);
        let lastError: string | null = null;
        try {
          for await (const pr of env.provider.listPullRequestsUpdatedSince({
            connection: env.connection,
            since: pullRequestsSince,
          })) {
            await withIntegrationLock(env, () => syncPullRequest(env, pr));
          }
        } catch (error) {
          if (!(error instanceof ProviderError && error.kind === 'forbidden')) throw error;
          lastError = error.message;
        }
        await db
          .update(integrations)
          .set({ lastPolledAt: startedAt, lastError })
          .where(eq(integrations.id, row.id));
      });
    },
  };
}

export type Sync = ReturnType<typeof createSync>;

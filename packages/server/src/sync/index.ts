import { IntegrationId, type IssueId, type MilestoneId, webhookHealth } from '@tail/domain';
import { and, eq, inArray } from 'drizzle-orm';
import { integrations, issues, milestoneLinks } from '../db/schema/index.ts';
import type { ProviderKind, WebhookRequest } from '../providers/types.ts';
import { schedulePoll } from '../services/integrations.ts';
import {
  type IntegrationRow,
  loadIntegration,
  recordingErrors,
  type SyncDeps,
  syncEnv,
  withIntegrationLock,
  withPollLock,
} from './context.ts';
import { applyInstallationEvent, integrationsFor, parseAppDelivery } from './github-app-webhook.ts';
import { pullRemoteIssue, pushLocalIssue } from './issues.ts';
import { syncMilestoneLinks } from './milestones.ts';
import { pollOnce } from './poll.ts';
import { syncPullRequest } from './pull-requests.ts';

export type { SyncDeps } from './context.ts';

export type WebhookOutcome = 'queued' | 'ignored' | 'unauthorized' | 'not_found';

/** The provider-neutral two-way sync (ADR 0002). Every entry point is safe to run twice. */
export function createSync(deps: SyncDeps) {
  const { db, jobs } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * Takes a verified delivery for one integration: marks webhooks as working, which ends the
   * faster polling of degraded mode, and queues the pull.
   */
  async function accept(row: IntegrationRow, request: WebhookRequest): Promise<WebhookOutcome> {
    await db
      .update(integrations)
      .set({ lastWebhookAt: now(), webhookMissedAt: null, webhookProblem: null })
      .where(eq(integrations.id, row.id));
    if (webhookHealth(row).state === 'degraded') await schedulePoll(jobs, row.id);
    const event = deps.providers.get(row.provider).parseWebhook({ request });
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
  }

  async function activeEnv(integrationId: IntegrationId) {
    const row = await loadIntegration(deps, integrationId);
    return row?.status === 'active' ? syncEnv(deps, row) : null;
  }

  return {
    /**
     * Checks a GitLab webhook delivery, which carries its integration's secret, and queues a
     * pull; does no other work.
     */
    async receiveWebhook(input: {
      provider: ProviderKind;
      integrationId: string;
      request: WebhookRequest;
    }): Promise<WebhookOutcome> {
      const id = IntegrationId.safeParse(input.integrationId);
      const row = id.success ? await loadIntegration(deps, id.data) : null;
      if (!row || row.provider !== input.provider || !row.webhookSecretCiphertext) {
        return 'not_found';
      }
      const provider = deps.providers.get(row.provider);
      const secret = deps.secrets.open(row.webhookSecretCiphertext);
      if (!provider.verifyWebhook({ request: input.request, secret })) return 'unauthorized';
      return accept(row, input.request);
    },

    /**
     * Checks a delivery to the GitHub App's webhook against the app's secret, then hands it to
     * every integration syncing its repository, or applies an installation change.
     */
    async receiveAppWebhook(input: { request: WebhookRequest }): Promise<WebhookOutcome> {
      const app = await deps.githubApp?.credentials().catch(() => null);
      if (!app) return 'not_found';
      const provider = deps.providers.get('github');
      if (!provider.verifyWebhook({ request: input.request, secret: app.webhookSecret })) {
        return 'unauthorized';
      }
      const delivery = parseAppDelivery(input.request);
      if (delivery.kind === 'ignored') return 'ignored';
      if (delivery.kind !== 'repository') return applyInstallationEvent(deps, delivery);
      let outcome: WebhookOutcome = 'ignored';
      for (const row of await integrationsFor(deps, delivery)) {
        if ((await accept(row, input.request)) === 'queued') outcome = 'queued';
      }
      return outcome;
    },

    async pullIssue(payload: { integrationId: IntegrationId; externalId: string }) {
      const env = await activeEnv(payload.integrationId);
      if (!env) return;
      await recordingErrors(env, () =>
        withIntegrationLock(env, () => pullRemoteIssue(env, payload.externalId)),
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

    /** Merges a Tail milestone with its copy in every repository that has one. */
    async pushMilestone(payload: { milestoneId: MilestoneId }) {
      const linked = db
        .select({ id: milestoneLinks.integrationId })
        .from(milestoneLinks)
        .where(eq(milestoneLinks.milestoneId, payload.milestoneId));
      const rows = await db
        .select()
        .from(integrations)
        .where(and(inArray(integrations.id, linked), eq(integrations.status, 'active')));
      for (const row of rows) {
        const env = syncEnv(deps, row);
        await recordingErrors(env, () =>
          withIntegrationLock(env, () => syncMilestoneLinks(env, payload.milestoneId)),
        );
      }
    },

    /**
     * Reconciles the whole integration from state: provider issues changed since the cursor,
     * Tail issues and comments the provider lacks, and recently updated pull requests.
     */
    async poll(payload: { integrationId: IntegrationId }) {
      const row = await loadIntegration(deps, payload.integrationId);
      if (!row) {
        await jobs.unschedule('sync.poll', payload.integrationId);
        return;
      }
      if (row.status !== 'active') return;
      const env = syncEnv(deps, row);
      await recordingErrors(env, () => withPollLock(env, () => pollOnce(env, row)));
    },
  };
}

export type Sync = ReturnType<typeof createSync>;

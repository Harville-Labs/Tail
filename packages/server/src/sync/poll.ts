import {
  initialCursor,
  missedByWebhook,
  nextCursor,
  type PollCursor,
  webhookHealth,
} from '@tail/domain';
import { and, asc, eq, lt } from 'drizzle-orm';
import { externalLinks, integrations } from '../db/schema/index.ts';
import { reserveFor } from '../providers/metered-fetch.ts';
import { ProviderError } from '../providers/types.ts';
import { schedulePoll } from '../services/integrations.ts';
import { outboundBacklog } from './catch-up.ts';
import type { IntegrationRow, SyncEnv } from './context.ts';
import { withIntegrationLock } from './context.ts';
import { pushLocalIssue, syncRemoteIssue } from './issues.ts';
import { syncLabels } from './labels.ts';
import { syncMilestoneLinks } from './milestones.ts';
import { syncPullRequest } from './pull-requests.ts';

const POLL_OVERLAP_MS = 60_000;
const PULL_REQUEST_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
/** Pages one poll run walks before it hands the rest to a follow-up run. */
const PAGES_PER_RUN = 10;
/** Tail issues one poll run pushes; the rest wait for the next run. */
const OUTBOUND_PER_RUN = 50;
/** A rough count of requests one page of issues costs: the listing and each issue's comments. */
const REQUESTS_PER_PAGE = 101;
const WEBHOOK_CHECK_MS = 60 * 60_000;
/** Linked issues one poll run re-reads, oldest sync first. */
const RECHECKS_PER_RUN = 10;
const RECHECK_AFTER_MS = 24 * 60 * 60_000;

function cursorFor(row: IntegrationRow, env: SyncEnv): PollCursor {
  if (row.pollCursor) return row.pollCursor;
  if (row.lastPolledAt) {
    const since = new Date(row.lastPolledAt.getTime() - POLL_OVERLAP_MS).toISOString();
    return { since, page: 1, openOnly: false };
  }
  return initialCursor(env.importRule);
}

/**
 * When the follow-up run of a long catch-up may start. With most of the budget left it starts
 * at once; below half, the remaining runs are spread evenly until the budget resets.
 */
function followUpAt(env: SyncEnv): Date {
  const now = env.now();
  const budget = env.budget?.(env.connection);
  if (!budget || budget.remaining > budget.limit / 2) return now;
  const spendable = Math.max(1, budget.remaining - reserveFor(budget.limit));
  const runs = Math.max(1, spendable / (REQUESTS_PER_PAGE * PAGES_PER_RUN));
  const untilReset = Math.max(0, budget.resetAt.getTime() - now.getTime());
  return new Date(now.getTime() + untilReset / runs);
}

/** Walks the provider's issues from the saved cursor, saving it after every page. */
async function pullPages(env: SyncEnv, row: IntegrationRow) {
  let cursor = cursorFor(row, env);
  let missedAt: Date | null = null;
  for (let pages = 0; pages < PAGES_PER_RUN; pages++) {
    const page = await env.provider
      .listIssuePage({
        connection: env.connection,
        since: cursor.since ? new Date(cursor.since) : null,
        page: cursor.page,
        openOnly: cursor.openOnly,
      })
      .catch(async (error: unknown) => {
        if (error instanceof ProviderError && error.kind === 'not_found') {
          await env.provider.checkRepository({ connection: env.connection });
        }
        throw error;
      });
    for (const remote of page.issues) {
      const changed = await withIntegrationLock(env, () =>
        syncRemoteIssue(env, remote, { fresh: false }),
      );
      const now = env.now();
      if (
        changed &&
        missedByWebhook({
          changedAt: remote.updatedAt,
          lastWebhookAt: row.lastWebhookAt,
          connectedAt: row.createdAt,
          now,
        })
      ) {
        missedAt = now;
      }
    }
    const next = nextCursor(cursor, page);
    cursor = next.cursor;
    await env.db
      .update(integrations)
      .set({ pollCursor: cursor })
      .where(eq(integrations.id, row.id));
    if (next.done) return { done: true, missedAt };
  }
  return { done: false, missedAt };
}

async function pushBacklog(env: SyncEnv) {
  for (const issueId of await outboundBacklog(env, OUTBOUND_PER_RUN)) {
    await withIntegrationLock(env, () => pushLocalIssue(env, issueId));
  }
}

/**
 * Re-reads a few links that have not synced for a day. A listing never shows an issue that was
 * deleted or transferred, so without this a missed webhook would leave its link pointing at
 * nothing. Each link is re-merged or, if the provider no longer has it, unlinked.
 */
async function recheckLinks(env: SyncEnv) {
  const before = new Date(env.now().getTime() - (env.recheckLinksAfterMs ?? RECHECK_AFTER_MS));
  const stale = await env.db
    .select({ issueId: externalLinks.issueId })
    .from(externalLinks)
    .where(
      and(
        eq(externalLinks.integrationId, env.integration.id),
        eq(externalLinks.kind, 'issue'),
        lt(externalLinks.updatedAt, before),
      ),
    )
    .orderBy(asc(externalLinks.updatedAt))
    .limit(RECHECKS_PER_RUN);
  for (const { issueId } of stale) {
    if (issueId) await withIntegrationLock(env, () => pushLocalIssue(env, issueId));
  }
}

async function linkPullRequests(env: SyncEnv, row: IntegrationRow, startedAt: Date) {
  const since = row.lastPolledAt
    ? new Date(row.lastPolledAt.getTime() - POLL_OVERLAP_MS)
    : new Date(startedAt.getTime() - PULL_REQUEST_LOOKBACK_MS);
  try {
    for await (const pr of env.provider.listPullRequestsUpdatedSince({
      connection: env.connection,
      since,
    })) {
      await withIntegrationLock(env, () => syncPullRequest(env, pr));
    }
    return null;
  } catch (error) {
    if (!(error instanceof ProviderError && error.kind === 'forbidden')) throw error;
    return error.message;
  }
}

/** Asks the provider about Tail's webhook at most hourly; `null` means it reported no problem. */
async function checkWebhook(env: SyncEnv, row: IntegrationRow) {
  const now = env.now();
  if (!env.origin) return {};
  if (row.webhookCheckedAt && now.getTime() - row.webhookCheckedAt.getTime() < WEBHOOK_CHECK_MS) {
    return {};
  }
  const url = env.provider.webhookUrl({ origin: env.origin, integrationId: row.id });
  const status = await env.provider.getWebhookStatus({ connection: env.connection, url });
  return {
    webhookCheckedAt: now,
    webhookProblem: status.state === 'problem' ? status.detail : null,
  };
}

/**
 * One poll run: merge labels, pull what changed on the provider page by page, push what Tail has
 * that the provider lacks, merge linked milestones, link recent pull requests, and judge whether
 * webhooks are arriving. A long
 * catch-up stops after a few pages and queues its own follow-up, paced by the rate budget.
 */
export async function pollOnce(env: SyncEnv, row: IntegrationRow): Promise<void> {
  const startedAt = env.now();
  await withIntegrationLock(env, () => syncLabels(env));
  const pulled = await pullPages(env, row);
  await pushBacklog(env);
  if (pulled.done) {
    await recheckLinks(env);
    await withIntegrationLock(env, () => syncMilestoneLinks(env));
  }
  if (!pulled.done) {
    await env.jobs.enqueue(
      'sync.poll',
      { integrationId: row.id },
      { startAfter: followUpAt(env), singletonKey: `poll-follow-up:${row.id}` },
    );
  }
  const pullRequestError = pulled.done ? await linkPullRequests(env, row, startedAt) : null;
  const webhook = await checkWebhook(env, row);
  const missedAt = pulled.missedAt ?? row.webhookMissedAt;
  await env.db
    .update(integrations)
    .set({
      updatedAt: env.now(),
      ...(pulled.done && { lastPolledAt: startedAt, lastError: pullRequestError }),
      ...(pulled.missedAt && { webhookMissedAt: pulled.missedAt }),
      ...webhook,
    })
    .where(eq(integrations.id, row.id));
  const before = webhookHealth(row).state === 'degraded';
  const after =
    webhookHealth({
      lastWebhookAt: row.lastWebhookAt,
      webhookMissedAt: missedAt,
      webhookProblem:
        'webhookProblem' in webhook ? (webhook.webhookProblem ?? null) : row.webhookProblem,
    }).state === 'degraded';
  if (before !== after) await schedulePoll(env.jobs, row.id, after);
}

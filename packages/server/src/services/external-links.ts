import type { Actor, IssueId, NotificationLink } from '@tail/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { externalLinks, integrations, pullOnOpen } from '../db/schema/index.ts';
import { inReserve } from '../providers/metered-fetch.ts';
import { authorize, issueProjectId, type ServiceContext } from './context.ts';
import { type DeletePlan, planDeletes } from './delete-plan.ts';

/**
 * A linked provider issue, or a pull or merge request with its title, state, and whether it
 * closes the issue. `kind` is `issue`, `pull_request` (GitHub), or `merge_request` (GitLab).
 */
export type ExternalLinkView = NotificationLink & {
  title: string | null;
  closesIssue: boolean | null;
  /** On an issue link: the provider's other assignees, shown read-only. */
  externalAssignees: string[];
};

/** The external records linked to an issue, oldest first. No permission check. */
export function issueLinks(db: Executor, issueId: IssueId): Promise<ExternalLinkView[]> {
  return db
    .select({
      provider: integrations.provider,
      kind: sql<string>`case when ${externalLinks.kind} = 'pull_request' and ${integrations.provider} = 'gitlab' then 'merge_request' else ${externalLinks.kind}::text end`,
      state: sql<string | null>`${externalLinks.pullRequestState}::text`,
      title: externalLinks.title,
      closesIssue: externalLinks.closesIssue,
      externalAssignees: externalLinks.unmatchedAssignees,
      repo: integrations.repo,
      externalNumber: externalLinks.externalNumber,
      externalUrl: externalLinks.externalUrl,
    })
    .from(externalLinks)
    .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
    .where(eq(externalLinks.issueId, issueId))
    .orderBy(asc(externalLinks.createdAt));
}

/** Opening an issue's page pulls each linked provider issue at most this often. */
export const PULL_ON_OPEN_SECONDS = 30;

export function externalLinkService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

  return {
    /** The GitHub and GitLab issues this issue is synced with, and the pull requests linked to it. */
    async listForIssue(actor: Actor, issueId: IssueId): Promise<ExternalLinkView[]> {
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      return issueLinks(db, issueId);
    },

    /** What deleting the issue does to each of its copies in GitHub and GitLab. */
    async deletePlan(actor: Actor, issueId: IssueId): Promise<DeletePlan> {
      const projectId = await issueProjectId(db, issueId);
      await authorize(db, actor, projectId, 'issue.read');
      return planDeletes(db, projectId, [issueId]);
    },

    /**
     * Queues `sync.pull-issue` for each provider issue linked to this one, so a page view shows
     * edits a lost webhook missed. Postgres keeps it to one pull per link every
     * PULL_ON_OPEN_SECONDS across all web replicas, and it skips integrations that are stopped
     * or whose token is down to its rate-limit reserve. Returns how many pulls it queued.
     */
    async requestPull(actor: Actor, issueId: IssueId, now = new Date()): Promise<number> {
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      const links = await db
        .select({
          id: externalLinks.id,
          integrationId: externalLinks.integrationId,
          externalId: externalLinks.externalId,
          rateLimit: integrations.rateLimit,
        })
        .from(externalLinks)
        .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
        .where(
          and(
            eq(externalLinks.issueId, issueId),
            eq(externalLinks.kind, 'issue'),
            eq(integrations.status, 'active'),
          ),
        );
      let queued = 0;
      for (const link of links) {
        const budget = link.rateLimit;
        if (budget && inReserve({ ...budget, resetAt: new Date(budget.resetAt) }, now)) continue;
        const claimed = await db.transaction(async (tx) => {
          const rows = await tx
            .insert(pullOnOpen)
            .values({ externalLinkId: link.id, requestedAt: sql`now()` })
            .onConflictDoUpdate({
              target: pullOnOpen.externalLinkId,
              set: { requestedAt: sql`now()` },
              setWhere: sql`${pullOnOpen.requestedAt} <= now() - make_interval(secs => ${PULL_ON_OPEN_SECONDS})`,
            })
            .returning({ id: pullOnOpen.externalLinkId });
          if (rows.length === 0) return false;
          const payload = { integrationId: link.integrationId, externalId: link.externalId };
          await jobs.enqueue('sync.pull-issue', payload, { tx });
          return true;
        });
        if (claimed) queued += 1;
      }
      return queued;
    },
  };
}

export type ExternalLinkService = ReturnType<typeof externalLinkService>;

import {
  type Actor,
  accountPromptDue,
  type IssueId,
  type LinkTarget,
  linkTargetKey,
  relevantLinkTargets,
  type UserId,
} from '@tail/domain';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import {
  accountLinks,
  accountPrompts,
  externalLinks,
  githubApps,
  integrations,
  memberships,
} from '../db/schema/index.ts';
import type { ProviderKind } from '../providers/types.ts';
import { webUrlOf } from './account-link-queries.ts';
import { authorize, issueProjectId, requireUser, type ServiceContext } from './context.ts';
import { redirectUriReady } from './github-app-checklist.ts';

/** One provider on the link-your-accounts step, with the login linked there, if any. */
export type LinkStep = LinkTarget & { webUrl: string; login: string | null };

export type AccountPromptView = {
  steps: LinkStep[];
  /** Whether sign-in should detour through the step. */
  due: boolean;
  /** Whether GitHub accepts Tail's redirect URI yet; null without a GitHub App. */
  githubRedirectReady: boolean | null;
};

async function relevantFor(db: Executor, userId: UserId): Promise<LinkTarget[]> {
  const [app] = await db.select({ apiUrl: githubApps.apiUrl }).from(githubApps);
  const rows = await db
    .selectDistinct({
      provider: integrations.provider,
      baseUrl: integrations.baseUrl,
      status: integrations.status,
    })
    .from(integrations)
    .innerJoin(memberships, eq(memberships.projectId, integrations.projectId))
    .where(eq(memberships.userId, userId));
  return relevantLinkTargets({ githubAppApiUrl: app?.apiUrl ?? null, integrations: rows });
}

/**
 * The step after sign-in that asks people to link the GitHub and GitLab accounts that matter on
 * this instance, and the quieter hint on issues that carry an assignee Tail can't map.
 */
export function accountPromptService(ctx: ServiceContext) {
  const { db } = ctx;
  const now = () => ctx.now?.() ?? new Date();

  async function prompt(userId: UserId) {
    const [row] = await db.select().from(accountPrompts).where(eq(accountPrompts.userId, userId));
    return row ?? null;
  }

  async function linksOf(userId: UserId) {
    return db
      .select({
        provider: accountLinks.provider,
        baseUrl: accountLinks.baseUrl,
        login: accountLinks.login,
      })
      .from(accountLinks)
      .where(eq(accountLinks.userId, userId));
  }

  async function view(userId: UserId): Promise<AccountPromptView> {
    const [relevant, links, answered, [app]] = await Promise.all([
      relevantFor(db, userId),
      linksOf(userId),
      prompt(userId),
      db
        .select({
          manifestVersion: githubApps.manifestVersion,
          callbackConfirmedAt: githubApps.callbackConfirmedAt,
        })
        .from(githubApps),
    ]);
    const loginAt = (target: LinkTarget) =>
      links.find((link) => linkTargetKey(link) === linkTargetKey(target))?.login ?? null;
    return {
      steps: relevant.map((target) => ({
        ...target,
        webUrl: webUrlOf(target.provider, target.baseUrl),
        login: loginAt(target),
      })),
      due: accountPromptDue({
        relevant,
        linked: links,
        dismissed: answered?.dismissedTargets ?? [],
      }),
      githubRedirectReady: app ? redirectUriReady(app) : null,
    };
  }

  return {
    async status(actor: Actor): Promise<AccountPromptView> {
      const user = requireUser(actor, 'link accounts');
      return view(user.userId);
    },

    /**
     * Skip for now: stops the step for every provider relevant today. One that becomes relevant
     * later, as when the user joins a project synced with another GitLab, brings it back.
     */
    async dismiss(actor: Actor): Promise<void> {
      const user = requireUser(actor, 'skip linking accounts');
      const relevant = (await relevantFor(db, user.userId)).map(linkTargetKey);
      const earlier = (await prompt(user.userId))?.dismissedTargets ?? [];
      const dismissedTargets = [...new Set([...earlier, ...relevant])].sort();
      await db
        .insert(accountPrompts)
        .values({ userId: user.userId, dismissedTargets, dismissedAt: now() })
        .onConflictDoUpdate({
          target: accountPrompts.userId,
          set: { dismissedTargets, dismissedAt: now() },
        });
    },

    /**
     * The providers to suggest linking on an issue: those where the issue has an assignee Tail
     * can't map to anyone and the viewer has no linked account, unless they hid the hint.
     */
    async issueHint(actor: Actor, issueId: IssueId): Promise<ProviderKind[]> {
      const user = requireUser(actor, 'see account hints');
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      if ((await prompt(user.userId))?.issueHintDismissedAt) return [];
      const unmapped = await db
        .selectDistinct({ provider: integrations.provider, baseUrl: integrations.baseUrl })
        .from(externalLinks)
        .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
        .where(
          and(
            eq(externalLinks.issueId, issueId),
            eq(externalLinks.kind, 'issue'),
            gt(sql`cardinality(${externalLinks.unmatchedAssignees})`, 0),
          ),
        );
      if (unmapped.length === 0) return [];
      const links = (await linksOf(user.userId)).map(linkTargetKey);
      const kinds = unmapped
        .filter((target) => !links.includes(linkTargetKey(target)))
        .map((target) => target.provider);
      return [...new Set(kinds)].sort();
    },

    /** Hides the issue hint for good; linking stays one click away in Settings. */
    async dismissIssueHint(actor: Actor): Promise<void> {
      const user = requireUser(actor, 'hide account hints');
      await db
        .insert(accountPrompts)
        .values({ userId: user.userId, issueHintDismissedAt: now() })
        .onConflictDoUpdate({
          target: accountPrompts.userId,
          set: { issueHintDismissedAt: now() },
        });
    },
  };
}

export type AccountPromptService = ReturnType<typeof accountPromptService>;

import type { AccountLinkId, AccountVerification, ProjectId, UserId } from '@tail/domain';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Executor, Transaction } from '../db/client.ts';
import {
  accountLinks,
  externalLinks,
  integrations,
  issues,
  memberships,
} from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { DEFAULT_BASE_URLS, type ProviderKind } from '../providers/types.ts';
import { ConflictError } from './errors.ts';

/** Where people open a provider, from the API root an integration stores. */
export function webUrlOf(provider: ProviderKind, baseUrl: string): string {
  const api = baseUrl.replace(/\/+$/, '');
  if (provider === 'gitlab') return api;
  return api === DEFAULT_BASE_URLS.github ? 'https://github.com' : api.replace(/\/api\/v3$/, '');
}

/** The login linked to a user on a provider, or null. */
export async function linkedLogin(
  db: Executor,
  userId: UserId,
  provider: ProviderKind,
  baseUrl: string,
): Promise<string | null> {
  const [row] = await db
    .select({ login: accountLinks.login })
    .from(accountLinks)
    .where(
      and(
        eq(accountLinks.userId, userId),
        eq(accountLinks.provider, provider),
        eq(accountLinks.baseUrl, baseUrl),
      ),
    );
  return row?.login ?? null;
}

/** Which of `logins` are linked to members of the project, by login. */
export async function linkedMembers(
  db: Executor,
  projectId: ProjectId,
  provider: ProviderKind,
  baseUrl: string,
  logins: readonly string[],
): Promise<Map<string, UserId>> {
  if (logins.length === 0) return new Map();
  const rows = await db
    .select({ login: accountLinks.login, userId: accountLinks.userId })
    .from(accountLinks)
    .innerJoin(
      memberships,
      and(eq(memberships.userId, accountLinks.userId), eq(memberships.projectId, projectId)),
    )
    .where(
      and(
        eq(accountLinks.provider, provider),
        eq(accountLinks.baseUrl, baseUrl),
        inArray(accountLinks.login, [...logins]),
      ),
    );
  return new Map(rows.map((row) => [row.login, row.userId]));
}

export type NewAccountLink = {
  userId: UserId;
  provider: ProviderKind;
  baseUrl: string;
  login: string;
  externalUserId: string | null;
  verifiedVia: AccountVerification;
};

/**
 * Saves a user's link, replacing their earlier one on that provider, and pushes the synced
 * issues there that they are assigned or named on, so the mapping applies at once.
 */
export async function saveAccountLink(
  db: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  link: NewAccountLink,
): Promise<void> {
  const login = link.login.toLowerCase();
  const [taken] = await db
    .select({ userId: accountLinks.userId })
    .from(accountLinks)
    .where(
      and(
        eq(accountLinks.provider, link.provider),
        eq(accountLinks.baseUrl, link.baseUrl),
        eq(accountLinks.login, login),
      ),
    );
  if (taken && taken.userId !== link.userId) {
    throw new ConflictError(
      `@${login} is already linked to another Tail user. An instance admin can remove that link in Admin → Users.`,
    );
  }
  await db
    .delete(accountLinks)
    .where(
      and(
        eq(accountLinks.userId, link.userId),
        eq(accountLinks.provider, link.provider),
        eq(accountLinks.baseUrl, link.baseUrl),
      ),
    );
  await db.insert(accountLinks).values({ ...link, login });
  await pushAffected(db, jobs, link.userId, link.provider, link.baseUrl, login);
}

/** Synced issues on the provider assigned to the user in Tail, or to the login there. */
export async function pushAffected(
  db: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  userId: UserId,
  provider: ProviderKind,
  baseUrl: string,
  login: string,
): Promise<void> {
  const onProvider = and(
    eq(externalLinks.kind, 'issue'),
    eq(integrations.provider, provider),
    eq(integrations.baseUrl, baseUrl),
  );
  const assigned = await db
    .selectDistinct({ issueId: issues.id })
    .from(issues)
    .innerJoin(externalLinks, eq(externalLinks.issueId, issues.id))
    .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
    .where(and(onProvider, eq(issues.assigneeId, userId)));
  const named = await db
    .selectDistinct({ issueId: externalLinks.issueId })
    .from(externalLinks)
    .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
    .where(and(onProvider, sql`${login} = any(${externalLinks.unmatchedAssignees})`));
  const ids = new Set([...assigned, ...named].map((row) => row.issueId));
  for (const issueId of ids) {
    if (issueId) await jobs.enqueue('sync.push-issue', { issueId }, { tx: db });
  }
}

/**
 * Removes a user's link. The login stays on the provider issues assigned to them in Tail as a
 * login Tail can't map, so the next push doesn't unassign them there.
 */
export async function removeAccountLink(
  db: Transaction,
  link: {
    id: AccountLinkId;
    userId: UserId;
    provider: ProviderKind;
    baseUrl: string;
    login: string;
  },
): Promise<void> {
  const assigned = db
    .select({ id: externalLinks.id })
    .from(externalLinks)
    .innerJoin(issues, eq(issues.id, externalLinks.issueId))
    .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
    .where(
      and(
        eq(externalLinks.kind, 'issue'),
        eq(integrations.provider, link.provider),
        eq(integrations.baseUrl, link.baseUrl),
        eq(issues.assigneeId, link.userId),
        sql`not ${link.login} = any(${externalLinks.unmatchedAssignees})`,
      ),
    );
  await db
    .update(externalLinks)
    .set({
      unmatchedAssignees: sql`array_append(${externalLinks.unmatchedAssignees}, ${link.login})`,
    })
    .where(inArray(externalLinks.id, assigned));
  await db.delete(accountLinks).where(eq(accountLinks.id, link.id));
}

import {
  findIssueReferences,
  type IntegrationId,
  type IssueId,
  type ScopeRepository,
  statusFromPullRequest,
  toWorkflow,
} from '@tail/domain';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { externalLinks, integrations, issues, projects } from '../db/schema/index.ts';
import type { ExternalPullRequest } from '../providers/types.ts';
import {
  type PullRequestLinkFields,
  savePullRequestLink,
  unlinkPullRequest,
} from '../services/sync-links.ts';
import type { SyncEnv } from './context.ts';

async function projectKey(env: SyncEnv): Promise<string> {
  const [row] = await env.db
    .select({ key: projects.key })
    .from(projects)
    .where(eq(projects.id, env.projectId));
  if (!row) throw new Error(`Project ${env.projectId} is gone.`);
  return row.key;
}

/** The project's other connected repositories, which the pull request may refer to. */
async function otherRepositories(env: SyncEnv): Promise<ScopeRepository<IntegrationId>[]> {
  const rows = await env.db
    .select({
      id: integrations.id,
      provider: integrations.provider,
      baseUrl: integrations.baseUrl,
      repo: integrations.repo,
    })
    .from(integrations)
    .where(and(eq(integrations.projectId, env.projectId), ne(integrations.id, env.integration.id)));
  return rows.map((row) => ({
    id: row.id,
    repo: row.repo,
    issueUrlPrefix: env.providers.get(row.provider).issueUrlPrefix(row),
  }));
}

/** The Tail issues a pull request refers to, and whether it closes each. */
async function targets(env: SyncEnv, pr: ExternalPullRequest): Promise<Map<IssueId, boolean>> {
  const refs = findIssueReferences(
    pr,
    {
      home: {
        id: env.integration.id,
        repo: env.connection.repo,
        issueUrlPrefix: pr.issueUrlPrefix,
      },
      others: await otherRepositories(env),
      projectKey: await projectKey(env),
    },
    env.provider.closingSyntax,
  );
  const found = new Map<IssueId, boolean>();
  const add = (issueId: IssueId | null, closes: boolean) => {
    if (issueId) found.set(issueId, closes || (found.get(issueId) ?? false));
  };
  const byRepository = Map.groupBy(refs.external, (r) => r.repository);
  for (const [integrationId, external] of byRepository) {
    const closes = new Map(external.map((r) => [r.number, r.closes]));
    const rows = await env.db
      .select({ issueId: externalLinks.issueId, number: externalLinks.externalNumber })
      .from(externalLinks)
      .where(
        and(
          eq(externalLinks.integrationId, integrationId),
          eq(externalLinks.kind, 'issue'),
          inArray(externalLinks.externalNumber, [...closes.keys()]),
        ),
      );
    for (const row of rows) add(row.issueId, row.number !== null && !!closes.get(row.number));
  }
  const tail = new Map(refs.tail.map((r) => [r.number, r.closes]));
  if (tail.size > 0) {
    const rows = await env.db
      .select({ id: issues.id, number: issues.number })
      .from(issues)
      .where(and(eq(issues.projectId, env.projectId), inArray(issues.number, [...tail.keys()])));
    for (const row of rows) add(row.id, !!tail.get(row.number));
  }
  return found;
}

async function existingLinks(env: SyncEnv, pr: ExternalPullRequest) {
  const rows = await env.db
    .select()
    .from(externalLinks)
    .where(
      and(
        eq(externalLinks.integrationId, env.integration.id),
        eq(externalLinks.kind, 'pull_request'),
        eq(externalLinks.externalId, pr.externalId),
      ),
    );
  const byIssue = new Map<IssueId, PullRequestLinkFields>();
  for (const row of rows) {
    if (!row.issueId || !row.pullRequestState || row.closesIssue === null) continue;
    byIssue.set(row.issueId, {
      integrationId: row.integrationId,
      externalId: row.externalId,
      externalNumber: row.externalNumber ?? pr.number,
      externalUrl: row.externalUrl,
      title: row.title ?? '',
      pullRequestState: row.pullRequestState,
      closesIssue: row.closesIssue,
      externalUpdatedAt: row.externalUpdatedAt ?? pr.updatedAt,
    });
  }
  return byIssue;
}

/**
 * Links a pull request to the issues it refers to and moves their status by the domain rule.
 * The status moves first, so a retry after a failed link write still sees the old link and moves
 * the issue; once the link is saved, replaying the same pull request changes nothing.
 */
export async function syncPullRequest(env: SyncEnv, pr: ExternalPullRequest): Promise<void> {
  const wanted = await targets(env, pr);
  const previous = await existingLinks(env, pr);
  for (const [issueId, closesIssue] of wanted) {
    const link: PullRequestLinkFields = {
      integrationId: env.integration.id,
      externalId: pr.externalId,
      externalNumber: pr.number,
      externalUrl: pr.url,
      title: pr.title,
      pullRequestState: pr.state,
      closesIssue,
      externalUpdatedAt: pr.updatedAt,
    };
    const before = previous.get(issueId) ?? null;
    const issue = await env.services.issues.get(env.actor, issueId);
    const statuses = await env.services.statuses.list(env.actor, issue.projectId);
    const status = statusFromPullRequest(
      toWorkflow(statuses),
      issue.status,
      before && { state: before.pullRequestState, closes: before.closesIssue },
      { state: pr.state, closes: closesIssue },
    );
    if (status) {
      await env.services.issues.update(
        env.actor,
        issueId,
        { version: issue.version, status: status.id },
        { reason: { pullRequest: { number: pr.number, url: pr.url, state: pr.state } } },
      );
    }
    await env.db.transaction((tx) => savePullRequestLink(tx, env.jobs, issueId, link, before));
  }
  const stale = [...previous.keys()].filter((issueId) => !wanted.has(issueId));
  if (stale.length > 0) {
    await env.db.transaction((tx) =>
      unlinkPullRequest(tx, env.jobs, env.integration.id, pr.externalId, stale),
    );
  }
}

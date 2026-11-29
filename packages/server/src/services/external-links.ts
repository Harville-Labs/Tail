import type { Actor, IssueId, NotificationLink } from '@tail/domain';
import { asc, eq, sql } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { externalLinks, integrations } from '../db/schema/index.ts';
import { authorize, issueProjectId, type ServiceContext } from './context.ts';

export type ExternalLinkView = NotificationLink;

/** The external records linked to an issue, oldest first. No permission check. */
export function issueLinks(db: Executor, issueId: IssueId): Promise<ExternalLinkView[]> {
  return db
    .select({
      provider: integrations.provider,
      kind: sql<string>`${externalLinks.kind}::text`,
      state: sql<string | null>`null`,
      repo: integrations.repo,
      externalNumber: externalLinks.externalNumber,
      externalUrl: externalLinks.externalUrl,
    })
    .from(externalLinks)
    .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
    .where(eq(externalLinks.issueId, issueId))
    .orderBy(asc(externalLinks.createdAt));
}

export function externalLinkService(ctx: ServiceContext) {
  const { db } = ctx;

  return {
    /** The GitHub and GitLab issues this issue is synced with. */
    async listForIssue(actor: Actor, issueId: IssueId): Promise<ExternalLinkView[]> {
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      return issueLinks(db, issueId);
    },
  };
}

export type ExternalLinkService = ReturnType<typeof externalLinkService>;

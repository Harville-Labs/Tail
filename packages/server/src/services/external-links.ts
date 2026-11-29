import type { Actor, IssueId } from '@tail/domain';
import { asc, eq } from 'drizzle-orm';
import { externalLinks, integrations } from '../db/schema/index.ts';
import { authorize, issueProjectId, type ServiceContext } from './context.ts';

export type ExternalLinkView = {
  provider: 'github' | 'gitlab';
  repo: string;
  externalNumber: number | null;
  externalUrl: string;
};

export function externalLinkService(ctx: ServiceContext) {
  const { db } = ctx;

  return {
    /** The GitHub and GitLab issues this issue is synced with. */
    async listForIssue(actor: Actor, issueId: IssueId): Promise<ExternalLinkView[]> {
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      return db
        .select({
          provider: integrations.provider,
          repo: integrations.repo,
          externalNumber: externalLinks.externalNumber,
          externalUrl: externalLinks.externalUrl,
        })
        .from(externalLinks)
        .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
        .where(eq(externalLinks.issueId, issueId))
        .orderBy(asc(externalLinks.createdAt));
    },
  };
}

export type ExternalLinkService = ReturnType<typeof externalLinkService>;

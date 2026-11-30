import type { IssueId, ProjectId } from '@tail/domain';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { externalLinks, integrations, issues, projects } from '../db/schema/index.ts';
import type { ProviderKind } from '../providers/types.ts';

/**
 * What deleting a Tail issue does to one synced copy: `delete` deletes it, or closes it as not
 * planned with a comment if the provider refuses; `close` closes it so, since the provider
 * already refused a deletion in that repository. `waits` says sync with the repository is paused
 * or stopped, so it happens once sync resumes.
 */
export type DeletePlanCopy = {
  issueKey: string;
  provider: ProviderKind;
  repo: string;
  externalNumber: number | null;
  externalUrl: string;
  outcome: 'delete' | 'close';
  waits: boolean;
};

/** The copies a deletion reaches, at most `SHOWN` of them, and how many there are in all. */
export type DeletePlan = { copies: DeletePlanCopy[]; total: number };

const SHOWN = 50;

/** What deleting these issues does in GitHub and GitLab, by issue number. No permission check. */
export async function planDeletes(
  db: Executor,
  projectId: ProjectId,
  issueIds: readonly IssueId[],
): Promise<DeletePlan> {
  if (issueIds.length === 0) return { copies: [], total: 0 };
  const where = and(
    eq(issues.projectId, projectId),
    inArray(issues.id, [...issueIds]),
    eq(externalLinks.kind, 'issue'),
  );
  const rows = await db
    .select({
      projectKey: projects.key,
      number: issues.number,
      provider: integrations.provider,
      repo: integrations.repo,
      status: integrations.status,
      unsupported: integrations.unsupportedFields,
      externalNumber: externalLinks.externalNumber,
      externalUrl: externalLinks.externalUrl,
    })
    .from(externalLinks)
    .innerJoin(issues, eq(issues.id, externalLinks.issueId))
    .innerJoin(projects, eq(projects.id, issues.projectId))
    .innerJoin(integrations, eq(integrations.id, externalLinks.integrationId))
    .where(where)
    .orderBy(asc(issues.number), asc(integrations.repo))
    .limit(SHOWN);
  const [all] = await db
    .select({ n: count() })
    .from(externalLinks)
    .innerJoin(issues, eq(issues.id, externalLinks.issueId))
    .where(where);
  return {
    total: all?.n ?? 0,
    copies: rows.map((row) => ({
      issueKey: `${row.projectKey}-${row.number}`,
      provider: row.provider,
      repo: row.repo,
      externalNumber: row.externalNumber,
      externalUrl: row.externalUrl,
      outcome: row.unsupported.includes('issue.delete') ? 'close' : 'delete',
      waits: row.status !== 'active',
    })),
  };
}

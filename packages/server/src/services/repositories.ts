import type { Actor, IntegrationId, IssueId, ProjectId } from '@tail/domain';
import { and, asc, eq, not, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Transaction } from '../db/client.ts';
import { externalLinks, integrations, issueSyncTargets } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import type { ProviderKind } from '../providers/types.ts';
import { authorize, issueProjectId, type ServiceContext } from './context.ts';
import { ConflictError, InvalidInputError, parseInput } from './errors.ts';
import { unlinkedSinceChosen } from './sync-links.ts';

/** A repository named by its integration id or by its path, like `owner/name`. */
export const RepositoryRef = z.string().trim().min(1).max(300);
export const RepositoryRefs = z.array(RepositoryRef).max(20);

/** A repository connected to a project, as anyone who can read its issues may see it. */
export type RepositoryView = {
  id: IntegrationId;
  provider: ProviderKind;
  repo: string;
  /** Whether new issues go into it unless their author picks otherwise. */
  selectedByDefault: boolean;
};

/**
 * Where an issue stands in one repository: `linked` to a provider issue, `pending` while a push
 * creates one, or `available` to open it there.
 */
export type IssueRepositoryView = RepositoryView & {
  state: 'linked' | 'pending' | 'available';
  externalUrl: string | null;
};

function projectRepositories(db: Executor, projectId: ProjectId): Promise<RepositoryView[]> {
  return db
    .select({
      id: integrations.id,
      provider: integrations.provider,
      repo: integrations.repo,
      selectedByDefault: integrations.pushNewIssues,
    })
    .from(integrations)
    .where(eq(integrations.projectId, projectId))
    .orderBy(asc(integrations.createdAt));
}

/** The integrations that `refs` name, each an integration id or a repository path. */
export function resolveRepositories(
  rows: readonly RepositoryView[],
  refs: readonly string[],
): IntegrationId[] {
  const chosen = new Set<IntegrationId>();
  for (const ref of refs) {
    const byId = rows.find((row) => row.id === ref);
    const byPath = rows.filter((row) => row.repo.toLowerCase() === ref.toLowerCase());
    const found = byId ? [byId] : byPath;
    if (found.length > 1) {
      throw new InvalidInputError(
        `${ref} names more than one connected repository. Pass the repository's id instead.`,
      );
    }
    const [row] = found;
    if (!row) {
      const known = rows.map((r) => r.repo).join(', ') || 'none';
      throw new InvalidInputError(
        `${ref} is not a repository connected to this project. Connected repositories: ${known}.`,
      );
    }
    chosen.add(row.id);
  }
  return [...chosen];
}

/**
 * The repositories a new issue goes into: the ones `refs` name, or, when it names none, the
 * ones selected by default. A paused repository gets the issue when its sync resumes.
 */
export async function chooseRepositories(
  db: Executor,
  projectId: ProjectId,
  refs: readonly string[] | undefined,
): Promise<IntegrationId[]> {
  const rows = await projectRepositories(db, projectId);
  if (refs === undefined) {
    return rows.filter((r) => r.selectedByDefault).map((r) => r.id);
  }
  return resolveRepositories(rows, refs);
}

/**
 * Records that the issue should exist in these repositories and queues the push that creates
 * it there. Adding one again restarts it, so an explicit choice outlasts an earlier unlink.
 */
export async function addSyncTargets(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  issueId: IssueId,
  integrationIds: readonly IntegrationId[],
): Promise<void> {
  if (integrationIds.length === 0) return;
  await tx
    .insert(issueSyncTargets)
    .values(integrationIds.map((integrationId) => ({ issueId, integrationId })))
    .onConflictDoUpdate({
      target: [issueSyncTargets.issueId, issueSyncTargets.integrationId],
      set: { createdAt: sql`now()` },
    });
  await jobs.enqueue('sync.push-issue', { issueId }, { tx });
}

async function issueRepositories(db: Executor, issueId: IssueId, projectId: ProjectId) {
  const rows = await projectRepositories(db, projectId);
  const links = await db
    .select({ integrationId: externalLinks.integrationId, url: externalLinks.externalUrl })
    .from(externalLinks)
    .where(and(eq(externalLinks.issueId, issueId), eq(externalLinks.kind, 'issue')));
  const live = await db
    .select({ integrationId: issueSyncTargets.integrationId })
    .from(issueSyncTargets)
    .where(and(eq(issueSyncTargets.issueId, issueId), not(unlinkedSinceChosen())));
  return rows.map((row): IssueRepositoryView => {
    const link = links.find((l) => l.integrationId === row.id);
    const pending = live.some((t) => t.integrationId === row.id);
    const state = link ? 'linked' : pending ? 'pending' : 'available';
    return { ...row, state, externalUrl: link?.url ?? null };
  });
}

export function repositoryService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

  return {
    /** The repositories connected to the project, for choosing where a new issue goes. */
    async listForProject(actor: Actor, projectId: ProjectId): Promise<RepositoryView[]> {
      await authorize(db, actor, projectId, 'issue.read');
      return projectRepositories(db, projectId);
    },

    /** Each connected repository and whether the issue is in it. */
    async listForIssue(actor: Actor, issueId: IssueId): Promise<IssueRepositoryView[]> {
      const projectId = await issueProjectId(db, issueId);
      await authorize(db, actor, projectId, 'issue.read');
      return issueRepositories(db, issueId, projectId);
    },

    /** Opens the issue in another connected repository too. Adding one it is in does nothing. */
    async addToIssue(
      actor: Actor,
      issueId: IssueId,
      repository: string,
    ): Promise<IssueRepositoryView[]> {
      const projectId = await issueProjectId(db, issueId);
      const { project } = await authorize(db, actor, projectId, 'issue.edit');
      if (project.archivedAt) throw new ConflictError('This project is archived.');
      const ref = parseInput(RepositoryRef, repository);
      const current = await issueRepositories(db, issueId, projectId);
      const [integrationId] = resolveRepositories(current, [ref]);
      const row = current.find((r) => r.id === integrationId);
      if (integrationId && row?.state === 'available') {
        await db.transaction((tx) => addSyncTargets(tx, jobs, issueId, [integrationId]));
      }
      return issueRepositories(db, issueId, projectId);
    },
  };
}

export type RepositoryService = ReturnType<typeof repositoryService>;

import { and, eq, inArray, sql } from 'drizzle-orm';
import { comments, externalLinks, integrations, issueSyncTargets } from '../db/schema/index.ts';
import type { IssueGone } from '../providers/types.ts';
import { recordActivity } from '../services/activity.ts';
import { recordSyncAudit } from '../services/sync-audit.ts';
import { issueLinkCount } from '../services/sync-links.ts';
import type { SyncEnv } from './context.ts';

type LinkRow = typeof externalLinks.$inferSelect;
type Transferred = Extract<IssueGone, { kind: 'transferred' }>;

/** The issue's comment links in this integration, as a subquery of comment ids. */
function commentsOf(env: SyncEnv, issueId: NonNullable<LinkRow['issueId']>) {
  return env.db.select({ id: comments.id }).from(comments).where(eq(comments.issueId, issueId));
}

async function subjectOf(env: SyncEnv, issueId: NonNullable<LinkRow['issueId']>) {
  const issue = await env.services.issues.get(env.actor, issueId);
  return `${issue.key} ${issue.title}`;
}

/**
 * Removes the link to an issue the provider no longer syncs and says so on the Tail issue, which
 * is kept. A transfer to a repository the project does not sync is also audited.
 */
async function unlink(env: SyncEnv, link: LinkRow, reason: IssueGone['kind']): Promise<void> {
  const issueId = link.issueId;
  if (!issueId) return;
  const subject = reason === 'transferred' ? await subjectOf(env, issueId) : null;
  await env.db.transaction(async (tx) => {
    await tx
      .delete(externalLinks)
      .where(
        and(
          eq(externalLinks.integrationId, env.integration.id),
          eq(externalLinks.kind, 'comment'),
          inArray(externalLinks.commentId, commentsOf(env, issueId)),
        ),
      );
    await tx.delete(externalLinks).where(eq(externalLinks.id, link.id));
    if ((await issueLinkCount(tx, issueId)) > 0) {
      await env.jobs.enqueue('sync.push-issue', { issueId }, { tx });
    }
    await recordActivity(tx, env, {
      projectId: env.projectId,
      issueId,
      actor: env.actor,
      kind: 'sync.unlinked',
      payload: {
        integrationId: env.integration.id,
        externalUrl: link.externalUrl,
        externalNumber: link.externalNumber,
        reason,
      },
    });
    if (subject) {
      await recordSyncAudit(tx, {
        projectId: env.projectId,
        integrationId: env.integration.id,
        kind: 'issue.transferred',
        subject,
        externalUrl: link.externalUrl,
      });
    }
  });
}

/**
 * An issue deleted on the provider: its link goes first, so deleting the Tail issue queues the
 * deletion of its copies in the project's other repositories but not in this one.
 */
async function removeDeleted(env: SyncEnv, link: LinkRow): Promise<void> {
  const issueId = link.issueId;
  if (!issueId) return;
  const subject = await subjectOf(env, issueId);
  await env.db.delete(externalLinks).where(eq(externalLinks.id, link.id));
  await env.services.issues.remove(env.actor, issueId);
  await recordSyncAudit(env.db, {
    projectId: env.projectId,
    integrationId: env.integration.id,
    kind: 'issue.deleted',
    subject,
    externalUrl: link.externalUrl,
  });
}

/** The project's integration for the repository an issue moved to, in any state. */
async function connectedRepository(env: SyncEnv, repo: string) {
  const [row] = await env.db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.projectId, env.projectId),
        eq(integrations.provider, env.integration.provider),
        eq(integrations.baseUrl, env.integration.baseUrl),
        sql`lower(${integrations.repo}) = lower(${repo})`,
      ),
    );
  return row ?? null;
}

/**
 * Follows an issue moved to another repository the project syncs: the issue's link, its comment
 * links, and its sync target move to that integration, which then pulls it. Returns false, moving
 * nothing, when that repository's copy is already linked to some Tail issue.
 */
async function follow(env: SyncEnv, link: LinkRow, to: Transferred): Promise<boolean> {
  const { issueId } = link;
  const { repo, externalId } = to;
  if (!issueId || !repo || !externalId) return false;
  const target = await connectedRepository(env, repo);
  if (!target || target.id === env.integration.id) return false;
  const number = Number(externalId);
  const url = `${env.provider.issueUrlPrefix(target)}${number}`;
  return env.db.transaction(async (tx) => {
    const taken = await tx
      .select({ id: externalLinks.id })
      .from(externalLinks)
      .where(
        and(
          eq(externalLinks.integrationId, target.id),
          eq(externalLinks.kind, 'issue'),
          sql`(${externalLinks.externalId} = ${externalId} or ${externalLinks.issueId} = ${issueId})`,
        ),
      );
    if (taken.length > 0) return false;
    await tx
      .update(externalLinks)
      .set({
        integrationId: target.id,
        externalId,
        externalNumber: number,
        externalUrl: url,
      })
      .where(eq(externalLinks.id, link.id));
    await tx
      .update(externalLinks)
      .set({ integrationId: target.id })
      .where(
        and(
          eq(externalLinks.integrationId, env.integration.id),
          eq(externalLinks.kind, 'comment'),
          inArray(externalLinks.commentId, commentsOf(env, issueId)),
        ),
      );
    await tx
      .delete(issueSyncTargets)
      .where(
        and(
          eq(issueSyncTargets.issueId, issueId),
          eq(issueSyncTargets.integrationId, env.integration.id),
        ),
      );
    await tx
      .insert(issueSyncTargets)
      .values({ issueId, integrationId: target.id })
      .onConflictDoNothing();
    await env.jobs.enqueue('sync.pull-issue', { integrationId: target.id, externalId }, { tx });
    await recordActivity(tx, env, {
      projectId: env.projectId,
      issueId,
      actor: env.actor,
      kind: 'sync.transferred',
      payload: {
        integrationId: target.id,
        repo: target.repo,
        externalNumber: number,
        from: link.externalUrl,
      },
    });
    return true;
  });
}

/**
 * Settles a link whose provider issue `getIssue` no longer finds. The repository is checked
 * first, and a refused token or a missing repository throws and stops sync, so nothing is
 * deleted or unlinked for a problem with the connection. Then the provider says why: a deleted
 * issue is deleted in Tail, a move to a repository the project syncs is followed, and any other
 * move or a hidden issue unlinks it and keeps the Tail issue.
 */
export async function settleGone(env: SyncEnv, link: LinkRow): Promise<void> {
  await env.provider.checkRepository({ connection: env.connection });
  const why = await env.provider.issueGone({
    connection: env.connection,
    externalId: link.externalId,
  });
  if (!why) return;
  if (why.kind === 'deleted') return removeDeleted(env, link);
  if (why.kind === 'transferred' && (await follow(env, link, why))) return;
  await unlink(env, link, why.kind);
}

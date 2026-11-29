import { type Actor, IssueId, ProjectId, UserId } from '@tail/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '../db/client.ts';
import { issueRelations, issues } from '../db/schema/index.ts';
import { authorize, type ServiceContext } from './context.ts';
import { ServiceError } from './errors.ts';

/** The Postgres channel that issue and comment changes are announced on. */
export const LIVE_CHANNEL = 'tail_issue_changes';

/** How many issue ids one announcement carries; Postgres caps a notification at 8000 bytes. */
export const LIVE_IDS_PER_CHANGE = 150;

/**
 * What a change announcement carries: ids only, never content, so fanning it out leaks nothing.
 * `issueId` is null for a change to the project's statuses, which refreshes every project page.
 * A bulk action sends `issueIds` instead: every issue it changed in that project, and the issues
 * that show them.
 */
export const LiveChange = z.strictObject({
  projectId: ProjectId,
  issueId: IssueId.nullable(),
  issueIds: z.array(IssueId).max(LIVE_IDS_PER_CHANGE).optional(),
});
export type LiveChange = z.infer<typeof LiveChange>;

/**
 * Announces a change to an issue, its comments, or its links to every web replica. Postgres
 * delivers it when `tx` commits and drops it on rollback, so pages never reload for a change that
 * didn't happen. Call it before deleting the issue: it reads the issue's project.
 */
export async function announceChange(tx: Transaction, issueId: IssueId): Promise<void> {
  await tx.execute(
    sql`select pg_notify(${LIVE_CHANNEL}, json_build_object('projectId', ${issues.projectId}, 'issueId', ${issues.id})::text) from ${issues} where ${issues.id} = ${issueId}`,
  );
}

/**
 * Announces a change to an issue to the pages of the issues that show it: its parent, its
 * sub-issues, and the issues related to it, so an epic's progress or a blocked badge updates.
 */
export async function announceRelated(tx: Transaction, issueId: IssueId): Promise<void> {
  await tx.execute(sql`
    select pg_notify(${LIVE_CHANNEL}, json_build_object('projectId', i.project_id, 'issueId', i.id)::text)
    from ${issues} i
    where i.id in (select ${issues.parentId} from ${issues} where ${issues.id} = ${issueId})
      or i.parent_id = ${issueId}
      or i.id in (select ${issueRelations.toIssueId} from ${issueRelations} where ${issueRelations.fromIssueId} = ${issueId})
      or i.id in (select ${issueRelations.fromIssueId} from ${issueRelations} where ${issueRelations.toIssueId} = ${issueId})`);
}

/**
 * Announces a bulk action once: the changed issues and the issues that show them (parents,
 * sub-issues, related issues), grouped by project, at most LIVE_IDS_PER_CHANGE ids a message.
 * `deleted` issues are gone by the time this runs, so they are announced with `projectId`.
 */
export async function announceBulk(
  tx: Transaction,
  projectId: ProjectId,
  issueIds: readonly IssueId[],
  deleted = false,
): Promise<void> {
  if (issueIds.length === 0) return;
  const ids = sql`array[${sql.join(
    issueIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )}]`;
  const rows = deleted
    ? issueIds.map((id) => ({ project_id: projectId, id }))
    : ((await tx.execute(sql`
        select i.project_id, i.id from ${issues} i
        where i.id = any(${ids})
          or i.id in (select parent_id from ${issues} where id = any(${ids}))
          or i.parent_id = any(${ids})
          or i.id in (select ${issueRelations.toIssueId} from ${issueRelations} where ${issueRelations.fromIssueId} = any(${ids}))
          or i.id in (select ${issueRelations.fromIssueId} from ${issueRelations} where ${issueRelations.toIssueId} = any(${ids}))
        order by i.id`)) as unknown as { project_id: ProjectId; id: IssueId }[]);
  const byProject = new Map<ProjectId, IssueId[]>();
  for (const row of rows)
    byProject.set(row.project_id, [...(byProject.get(row.project_id) ?? []), row.id]);
  for (const [project, all] of byProject) {
    for (let i = 0; i < all.length; i += LIVE_IDS_PER_CHANGE) {
      const change: LiveChange = {
        projectId: project,
        issueId: null,
        issueIds: all.slice(i, i + LIVE_IDS_PER_CHANGE),
      };
      await tx.execute(sql`select pg_notify(${LIVE_CHANNEL}, ${JSON.stringify(change)})`);
    }
  }
}

/** The Postgres channel that changes to one user's inbox are announced on. */
export const INBOX_CHANNEL = 'tail_inbox_changes';

/** An inbox announcement: whose inbox changed, never what is in it. */
export const InboxChange = z.strictObject({ userId: UserId });
export type InboxChange = z.infer<typeof InboxChange>;

/** Tells each user's open pages that their inbox changed, when `tx` commits. */
export async function announceInbox(tx: Transaction, userIds: Iterable<UserId>): Promise<void> {
  for (const userId of new Set(userIds)) {
    await tx.execute(
      sql`select pg_notify(${INBOX_CHANNEL}, json_build_object('userId', ${userId}::uuid)::text)`,
    );
  }
}

/** Announces a change to a project's statuses, which refreshes every page of the project. */
export async function announceProjectChange(tx: Transaction, projectId: ProjectId): Promise<void> {
  await tx.execute(
    sql`select pg_notify(${LIVE_CHANNEL}, json_build_object('projectId', ${projectId}::uuid, 'issueId', null)::text)`,
  );
}

export function liveService(ctx: ServiceContext) {
  return {
    /** Whether the actor may hear about changes in the project: the rule for reading its issues. */
    async canWatch(actor: Actor, projectId: ProjectId): Promise<boolean> {
      try {
        await authorize(ctx.db, actor, projectId, 'issue.read');
        return true;
      } catch (caught) {
        if (caught instanceof ServiceError) return false;
        throw caught;
      }
    },
  };
}

export type LiveService = ReturnType<typeof liveService>;

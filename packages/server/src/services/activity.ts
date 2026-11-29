import {
  type Actor,
  actorRef,
  alertActivity,
  type IssueEventId,
  type IssueEventKind,
  type IssueId,
  type NotificationEvent,
  type ProjectId,
} from '@tail/domain';
import type { Config } from '../config.ts';
import type { Transaction } from '../db/client.ts';
import { issueEvents } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { notifyChat } from './notifications.ts';

export type IssueActivity = {
  projectId: ProjectId;
  issueId: IssueId;
  actor: Actor;
  kind: IssueEventKind;
  payload: Record<string, unknown>;
};

function chatEvent(activity: IssueActivity): NotificationEvent | null {
  if (activity.kind === 'issue.created') {
    return activity.payload.source === 'intake' ? 'issue.created_from_intake' : 'issue.created';
  }
  const { changes } = activity.payload;
  const statusChanged = typeof changes === 'object' && changes !== null && 'status' in changes;
  return activity.kind === 'issue.updated' && statusChanged ? 'issue.status_changed' : null;
}

/**
 * The one place an issue event happens. Appends the `issue_events` row and, in the same
 * transaction, queues everything that announces it: chat messages and email alerts.
 */
export async function recordActivity(
  tx: Transaction,
  ctx: { jobs: Pick<Jobs, 'enqueue'>; config: Pick<Config, 'mail'> },
  activity: IssueActivity,
): Promise<IssueEventId> {
  const actor = actorRef(activity.actor);
  const [row] = await tx
    .insert(issueEvents)
    .values({ issueId: activity.issueId, actor, kind: activity.kind, payload: activity.payload })
    .returning({ id: issueEvents.id });
  if (!row) throw new Error('Inserting the issue event returned no row.');
  const chat = chatEvent(activity);
  if (chat) await notifyChat(tx, ctx.jobs, activity.projectId, activity.issueId, chat);
  const alerts = alertActivity({ kind: activity.kind, actor, payload: activity.payload }, null);
  if (ctx.config.mail && alerts) {
    await ctx.jobs.enqueue('email.issue-event', { eventId: row.id }, { tx });
  }
  return row.id;
}

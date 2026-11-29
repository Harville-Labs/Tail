import {
  type Actor,
  actorRef,
  alertActivity,
  type BulkActionId,
  type IssueEventId,
  type IssueEventKind,
  type IssueId,
  NOTIFIED_ISSUE_FIELDS,
  type NotificationEvent,
  type ProjectId,
  type SystemActor,
} from '@tail/domain';
import type { Transaction } from '../db/client.ts';
import { issueEvents } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { announceChange, announceRelated } from './live.ts';
import { notifyChat } from './notifications.ts';

export type IssueActivity = {
  projectId: ProjectId;
  issueId: IssueId;
  actor: Actor | SystemActor;
  kind: IssueEventKind;
  payload: Record<string, unknown>;
  /**
   * The bulk action this event is part of. Its live update and its fan-out to inboxes and email
   * happen once for the whole action (`services/bulk.ts`), not once per event.
   */
  bulkActionId?: BulkActionId | undefined;
};

/**
 * What the chat pipeline does for an event: post or edit for `event`, edit only for a change to
 * a field the message shows, or nothing.
 */
function chatNotice(activity: IssueActivity): { event?: NotificationEvent } | null {
  if (activity.kind === 'issue.created') {
    return {
      event: activity.payload.source === 'intake' ? 'issue.created_from_intake' : 'issue.created',
    };
  }
  const { changes } = activity.payload;
  if (activity.kind !== 'issue.updated' || typeof changes !== 'object' || changes === null) {
    return null;
  }
  if ('status' in changes) return { event: 'issue.status_changed' };
  return NOTIFIED_ISSUE_FIELDS.some((field) => field in changes) ? {} : null;
}

/**
 * The one place an issue event happens. Appends the `issue_events` row and, in the same
 * transaction, queues everything that announces it: chat messages, the fan-out to inboxes and
 * email alerts, and the live update that refreshes open pages.
 */
export async function recordActivity(
  tx: Transaction,
  ctx: { jobs: Pick<Jobs, 'enqueue'> },
  activity: IssueActivity,
): Promise<IssueEventId> {
  const actor = actorRef(activity.actor);
  const [row] = await tx
    .insert(issueEvents)
    .values({
      issueId: activity.issueId,
      actor,
      kind: activity.kind,
      payload: activity.payload,
      bulkActionId: activity.bulkActionId ?? null,
    })
    .returning({ id: issueEvents.id });
  if (!row) throw new Error('Inserting the issue event returned no row.');
  const bulk = activity.bulkActionId !== undefined;
  if (!bulk) {
    await announceChange(tx, activity.issueId);
    await announceRelated(tx, activity.issueId);
  }
  const chat = chatNotice(activity);
  if (chat) await notifyChat(tx, ctx.jobs, activity.projectId, activity.issueId, chat.event);
  if (!bulk && alertActivity({ kind: activity.kind, actor, payload: activity.payload }, null)) {
    await ctx.jobs.enqueue('issue-event.fan-out', { eventId: row.id }, { tx });
  }
  return row.id;
}

import {
  type Actor,
  type ActorRef,
  ALERT_REASONS,
  type AlertDelivery,
  type AlertRecipient,
  alertActivity,
  alertRecipients,
  describeBulkChange,
  formatIssueKey,
  groupRecipients,
  INBOX_READ_RETENTION_DAYS,
  INBOX_REASONS,
  type InboxReason,
  type InboxRecipient,
  type IssueEventId,
  IssueId,
  inboxRecipients,
  inboxSummary,
  NotificationId,
  type UserActor,
  type UserId,
} from '@tail/domain';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import {
  bulkActions,
  integrations,
  issueEvents,
  issues,
  memberships,
  notifications,
  projects,
  user,
} from '../db/schema/index.ts';
import type { JobPayload } from '../jobs/index.ts';
import { queueEmailAlerts } from '../mail/email.ts';
import { loadAlertContext, loadAlertFacts } from '../mail/facts.ts';
import { requireUser, requireWriteScope, type ServiceContext } from './context.ts';
import { parseInput } from './errors.ts';
import { announceInbox } from './live.ts';

export const ListInboxInput = z.object({
  unread: z.boolean().optional(),
  cursor: NotificationId.optional(),
  limit: z.number().int().min(1).max(200).default(50),
});

export const MarkInboxReadInput = z.union([
  z.strictObject({ ids: z.array(NotificationId).min(1).max(500) }),
  z.strictObject({ issueId: IssueId }),
  z.strictObject({ all: z.literal(true) }),
]);

export type InboxEntryView = {
  id: NotificationId;
  reason: InboxReason;
  readAt: Date | null;
  createdAt: Date;
  /** Who made the change, as a display name. Never an intake reporter's email. */
  actor: string;
  /** What happened, as a phrase after the actor's name. */
  summary: string;
  issue: {
    id: IssueId;
    key: string;
    number: number;
    title: string;
    projectKey: string;
    projectName: string;
  };
};

export type InboxPage = { entries: InboxEntryView[]; nextCursor: NotificationId | null };

const DAY_MS = 24 * 60 * 60 * 1000;
const actorUser = alias(user, 'actor_user');

/** Entries of the actor's that they can still see: not archived, in a project they belong to. */
function visible(userId: UserId): SQL | undefined {
  const member = sql`exists (select 1 from ${memberships} where ${memberships.userId} = ${userId} and ${memberships.projectId} = ${issues.projectId})`;
  return and(eq(notifications.userId, userId), isNull(notifications.archivedAt), member);
}

function actorName(actor: ActorRef, userName: string | null, provider: string | null): string {
  switch (actor.kind) {
    case 'user':
      return userName ?? 'A former member';
    case 'intake':
      return 'Someone using the feedback form';
    case 'sync':
      return `Someone on ${provider === 'gitlab' ? 'GitLab' : 'GitHub'}`;
    case 'system':
      return 'Tail';
  }
}

async function userNames(db: Executor, ids: UserId[]): Promise<Map<UserId, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

function inboxUser(actor: Actor): UserActor {
  return requireUser(actor, 'have an inbox');
}

export function inboxService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

  return {
    /** The actor's inbox entries, newest first. */
    async list(actor: Actor, input: z.input<typeof ListInboxInput> = {}): Promise<InboxPage> {
      const me = inboxUser(actor);
      const f = parseInput(ListInboxInput, input);
      const rows = await db
        .select({
          entry: notifications,
          number: issues.number,
          title: issues.title,
          projectKey: projects.key,
          projectName: projects.name,
          event: { kind: issueEvents.kind, actor: issueEvents.actor, payload: issueEvents.payload },
          bulk: { phrases: bulkActions.phrases, items: bulkActions.items },
          actorName: actorUser.name,
          provider: integrations.provider,
        })
        .from(notifications)
        .innerJoin(issues, eq(issues.id, notifications.issueId))
        .innerJoin(projects, eq(projects.id, issues.projectId))
        .innerJoin(issueEvents, eq(issueEvents.id, notifications.issueEventId))
        .leftJoin(bulkActions, eq(bulkActions.id, notifications.bulkActionId))
        .leftJoin(actorUser, sql`${actorUser.id} = (${issueEvents.actor}->>'userId')::uuid`)
        .leftJoin(
          integrations,
          sql`${integrations.id} = (${issueEvents.actor}->>'integrationId')::uuid`,
        )
        .where(
          and(
            visible(me.userId),
            f.unread ? isNull(notifications.readAt) : undefined,
            f.cursor ? lt(notifications.id, f.cursor) : undefined,
          ),
        )
        .orderBy(desc(notifications.id))
        .limit(f.limit + 1);
      const page = rows.slice(0, f.limit);
      const activities = page.map((row) => alertActivity(row.event, null));
      const named = activities.flatMap((a) =>
        a?.kind === 'issue.changed' && a.assignee?.to ? [a.assignee.to] : [],
      );
      const names = await userNames(db, [...new Set(named)]);
      const nameOf = (userId: UserId) => names.get(userId) ?? 'a former member';
      const entries = page.map((row, i) => ({
        id: row.entry.id,
        reason: row.entry.reason,
        readAt: row.entry.readAt,
        createdAt: row.entry.createdAt,
        actor: actorName(row.event.actor, row.actorName, row.provider),
        summary: row.bulk?.items
          ? describeBulkChange(row.bulk.items.length, row.bulk.phrases ?? [])
          : inboxSummary(activities[i] ?? null, me.userId, nameOf),
        issue: {
          id: row.entry.issueId,
          key: formatIssueKey({ projectKey: row.projectKey, number: row.number }),
          number: row.number,
          title: row.title,
          projectKey: row.projectKey,
          projectName: row.projectName,
        },
      }));
      const last = page.at(-1);
      return { entries, nextCursor: rows.length > f.limit && last ? last.entry.id : null };
    },

    async unreadCount(actor: Actor): Promise<number> {
      const me = inboxUser(actor);
      const [row] = await db
        .select({ n: count() })
        .from(notifications)
        .innerJoin(issues, eq(issues.id, notifications.issueId))
        .where(and(visible(me.userId), isNull(notifications.readAt)));
      return row?.n ?? 0;
    },

    /** Marks entries read: chosen ones, every entry on one issue, or all. Returns how many. */
    async markRead(actor: Actor, input: z.input<typeof MarkInboxReadInput>): Promise<number> {
      const me = inboxUser(actor);
      requireWriteScope(me, 'mark notifications read');
      const which = parseInput(MarkInboxReadInput, input);
      const scope =
        'ids' in which
          ? inArray(notifications.id, which.ids)
          : 'issueId' in which
            ? eq(notifications.issueId, which.issueId)
            : undefined;
      return db.transaction(async (tx) => {
        const updated = await tx
          .update(notifications)
          .set({ readAt: new Date() })
          .where(and(eq(notifications.userId, me.userId), isNull(notifications.readAt), scope))
          .returning({ id: notifications.id });
        if (updated.length > 0) await announceInbox(tx, [me.userId]);
        return updated.length;
      });
    },

    /** Hides every entry on one issue until something new happens on it. */
    async archive(actor: Actor, issueId: IssueId): Promise<number> {
      const me = inboxUser(actor);
      requireWriteScope(me, 'archive notifications');
      const id = parseInput(IssueId, issueId);
      return db.transaction(async (tx) => {
        const now = new Date();
        const updated = await tx
          .update(notifications)
          .set({ archivedAt: now, readAt: sql`coalesce(${notifications.readAt}, now())` })
          .where(
            and(
              eq(notifications.userId, me.userId),
              eq(notifications.issueId, id),
              isNull(notifications.archivedAt),
            ),
          )
          .returning({ id: notifications.id });
        if (updated.length > 0) await announceInbox(tx, [me.userId]);
        return updated.length;
      });
    },

    /**
     * The `issue-event.fan-out` job: decides once who hears about an event, writes their inbox
     * entries, and, with email on, their email alerts. A rerun adds nothing.
     */
    async fanOut(payload: JobPayload<'issue-event.fan-out'>): Promise<void> {
      const context = await loadAlertContext(db, payload.eventId);
      if (!context) return;
      const { facts, delivery } = await loadAlertFacts(db, context);
      const recipients = inboxRecipients(facts);
      await db.transaction(async (tx) => {
        if (recipients.length > 0) {
          const added = await tx
            .insert(notifications)
            .values(
              recipients.map(({ userId, reason }) => ({
                userId,
                reason,
                issueId: context.issue.id,
                issueEventId: payload.eventId,
              })),
            )
            .onConflictDoNothing()
            .returning({ userId: notifications.userId });
          await announceInbox(
            tx,
            added.map((row) => row.userId),
          );
        }
        if (ctx.config.mail) {
          const alerts = alertRecipients(facts).map((r) => ({ ...r, eventId: payload.eventId }));
          await queueEmailAlerts(tx, jobs, alerts, delivery);
        }
      });
    },

    /**
     * The `bulk-action.fan-out` job: decides who hears about each event of a bulk action, as
     * the single-event fan-out does, then gives each person one inbox entry and one email alert
     * for the whole action, with their strongest reason. A rerun adds nothing.
     */
    async fanOutBulk(payload: JobPayload<'bulk-action.fan-out'>): Promise<void> {
      const events = await db
        .select({ id: issueEvents.id })
        .from(issueEvents)
        .where(eq(issueEvents.bulkActionId, payload.bulkActionId))
        .orderBy(asc(issueEvents.id));
      const inboxEvents: { eventId: IssueEventId; recipients: InboxRecipient[] }[] = [];
      const emailEvents: { eventId: IssueEventId; recipients: AlertRecipient[] }[] = [];
      const issueOf = new Map<IssueEventId, IssueId>();
      const delivery = new Map<UserId, AlertDelivery>();
      for (const { id } of events) {
        const context = await loadAlertContext(db, id);
        if (!context) continue;
        const loaded = await loadAlertFacts(db, context);
        issueOf.set(id, context.issue.id);
        for (const [userId, choice] of loaded.delivery) delivery.set(userId, choice);
        inboxEvents.push({ eventId: id, recipients: inboxRecipients(loaded.facts) });
        emailEvents.push({ eventId: id, recipients: alertRecipients(loaded.facts) });
      }
      const inbox = groupRecipients(inboxEvents, INBOX_REASONS);
      await db.transaction(async (tx) => {
        if (inbox.length > 0) {
          const added = await tx
            .insert(notifications)
            .values(
              inbox.map(({ userId, reason, eventId }) => ({
                userId,
                reason,
                issueId: issueOf.get(eventId) as IssueId,
                issueEventId: eventId,
                bulkActionId: payload.bulkActionId,
              })),
            )
            .onConflictDoNothing()
            .returning({ userId: notifications.userId });
          await announceInbox(
            tx,
            added.map((row) => row.userId),
          );
        }
        if (ctx.config.mail) {
          const alerts = groupRecipients(emailEvents, ALERT_REASONS);
          await queueEmailAlerts(tx, jobs, alerts, delivery, payload.bulkActionId);
        }
      });
    },

    /** Deletes read entries older than the retention period. Returns how many. */
    async cleanup(now: Date = new Date()): Promise<number> {
      const cutoff = new Date(now.getTime() - INBOX_READ_RETENTION_DAYS * DAY_MS);
      const removed = await db
        .delete(notifications)
        .where(and(isNotNull(notifications.readAt), lt(notifications.createdAt, cutoff)))
        .returning({ id: notifications.id });
      return removed.length;
    },
  };
}

export type InboxService = ReturnType<typeof inboxService>;

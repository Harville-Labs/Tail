import {
  type ActorRef,
  type AlertActivity,
  type AlertDelivery,
  type AlertFacts,
  type AlertReason,
  alertActivity,
  type BulkActionId,
  DEFAULT_ALERT_LEVEL,
  describeBulkChange,
  findMentions,
  formatIssueKey,
  type IssueEventId,
  issuePath,
  renderNotification,
  type UserId,
} from '@tail/domain';
import { and, asc, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import {
  alertPreferences,
  bulkActions,
  comments,
  integrations,
  issueEvents,
  issueSubscriptions,
  issues,
  memberships,
  projectAlertSettings,
  projects,
  user,
} from '../db/schema/index.ts';
import { issueLinks } from '../services/external-links.ts';
import { loadIssueViews } from '../services/issue-view.ts';
import { type AlertItem, alertHeadline, type BulkIssueLine } from './render.ts';

export const DEFAULT_DELIVERY: AlertDelivery = 'immediate';

export type AlertContext = {
  eventId: IssueEventId;
  at: Date;
  actor: ActorRef;
  activity: AlertActivity;
  issue: typeof issues.$inferSelect;
};

/** Loads an issue event as an alert activity, or null when it alerts no one or is gone. */
export async function loadAlertContext(
  db: Executor,
  eventId: IssueEventId,
): Promise<AlertContext | null> {
  const [row] = await db
    .select({ event: issueEvents, issue: issues })
    .from(issueEvents)
    .innerJoin(issues, eq(issues.id, issueEvents.issueId))
    .where(eq(issueEvents.id, eventId));
  if (!row) return null;
  const activity = alertActivity(row.event, row.issue.assigneeId);
  return activity
    ? { eventId, at: row.event.createdAt, actor: row.event.actor, activity, issue: row.issue }
    : null;
}

async function activityText(db: Executor, context: AlertContext): Promise<string> {
  if (context.activity.kind === 'issue.created') return context.issue.body;
  if (context.activity.kind !== 'comment.created') return '';
  const [comment] = await db
    .select({ body: comments.body })
    .from(comments)
    .where(eq(comments.id, context.activity.commentId));
  return comment?.body ?? '';
}

/**
 * Gathers everything `alertRecipients` and `inboxRecipients` decide on, plus each member's email
 * delivery choice. Commenters
 * count from the comments made by the time of the event, so a later comment changes nothing.
 */
export async function loadAlertFacts(
  db: Executor,
  context: AlertContext,
): Promise<{ facts: AlertFacts; delivery: Map<UserId, AlertDelivery> }> {
  const { issue } = context;
  const members = await db
    .select({
      userId: memberships.userId,
      name: user.name,
      email: user.email,
      verified: user.emailVerified,
      level: alertPreferences.level,
      delivery: alertPreferences.delivery,
      projectLevel: projectAlertSettings.level,
      watching: projectAlertSettings.watching,
    })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .leftJoin(alertPreferences, eq(alertPreferences.userId, memberships.userId))
    .leftJoin(
      projectAlertSettings,
      and(
        eq(projectAlertSettings.userId, memberships.userId),
        eq(projectAlertSettings.projectId, memberships.projectId),
      ),
    )
    .where(eq(memberships.projectId, issue.projectId));
  const commenters = await db
    .selectDistinct({ authorId: comments.authorId })
    .from(comments)
    .where(
      and(
        eq(comments.issueId, issue.id),
        isNotNull(comments.authorId),
        lte(comments.createdAt, context.at),
      ),
    );
  const subscriptions = await db
    .select({ userId: issueSubscriptions.userId, subscribed: issueSubscriptions.subscribed })
    .from(issueSubscriptions)
    .where(eq(issueSubscriptions.issueId, issue.id));
  const text = await activityText(db, context);

  return {
    facts: {
      activity: context.activity,
      actorUserId: context.actor.kind === 'user' ? context.actor.userId : null,
      reporterId: issue.reporterId,
      assigneeId: issue.assigneeId,
      commenterIds: new Set(commenters.flatMap((c) => (c.authorId ? [c.authorId] : []))),
      mentionedIds: findMentions(text, members),
      subscriptions: new Map(subscriptions.map((s) => [s.userId, s.subscribed])),
      projectWatcherIds: new Set(members.filter((m) => m.watching).map((m) => m.userId)),
      members: members.map((m) => ({
        userId: m.userId,
        level: m.projectLevel ?? m.level ?? DEFAULT_ALERT_LEVEL,
        verifiedEmail: m.verified,
      })),
    },
    delivery: new Map(members.map((m) => [m.userId, m.delivery ?? DEFAULT_DELIVERY])),
  };
}

async function actorName(db: Executor, context: AlertContext): Promise<string> {
  const { actor } = context;
  if (actor.kind === 'intake') return 'Someone using the feedback form';
  if (actor.kind === 'system') return 'Tail';
  if (actor.kind === 'user') {
    const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, actor.userId));
    return row?.name ?? 'Someone';
  }
  const [row] = await db
    .select({ provider: integrations.provider })
    .from(integrations)
    .where(eq(integrations.id, actor.integrationId));
  const place = row?.provider === 'gitlab' ? 'GitLab' : 'GitHub';
  if (context.activity.kind === 'comment.created') {
    const [comment] = await db
      .select({ author: comments.externalAuthor })
      .from(comments)
      .where(eq(comments.id, context.activity.commentId));
    if (comment?.author) return `${comment.author} on ${place}`;
  }
  return `Someone on ${place}`;
}

/**
 * Renders one alert for one recipient from the issue's current state. The issue view never
 * carries the intake reporter's email, so it cannot reach anyone's inbox.
 */
export async function loadAlertItem(
  db: Executor,
  origin: string,
  alert: {
    issueEventId: IssueEventId;
    userId: UserId;
    reason: AlertReason;
    bulkActionId?: BulkActionId | null;
  },
): Promise<AlertItem | null> {
  const context = await loadAlertContext(db, alert.issueEventId);
  if (!context) return null;
  const [view] = await loadIssueViews(db, {
    where: eq(issues.id, context.issue.id),
    showReporterEmail: false,
  });
  const [project] = await db
    .select({ key: projects.key, name: projects.name })
    .from(projects)
    .where(eq(projects.id, context.issue.projectId));
  if (!view || !project) return null;
  const assigneeName = view.assignee?.name ?? 'someone';
  const message = renderNotification({
    issue: view,
    project,
    issueUrl: `${origin}${issuePath({ projectKey: project.key, number: view.number })}`,
    links: await issueLinks(db, view.id),
  });
  if (alert.bulkActionId) {
    const bulk = await loadBulkSummary(db, origin, alert.bulkActionId, project.key);
    if (!bulk) return null;
    return {
      issueId: view.id,
      headline: `${await actorName(db, context)} ${describeBulkChange(bulk.count, bulk.phrases)}`,
      excerpt: null,
      message,
      projectName: project.name,
      reason: alert.reason,
      bulk: { count: bulk.count, issues: bulk.issues },
    };
  }
  return {
    issueId: view.id,
    headline: alertHeadline(
      context.activity,
      await actorName(db, context),
      view.key,
      alert.userId,
      (userId) => (userId === view.assignee?.id ? assigneeName : 'someone'),
    ),
    excerpt: (await activityText(db, context)) || null,
    message,
    projectName: project.name,
    reason: alert.reason,
  };
}

/** How many issues a bulk alert lists before saying how many more there are. */
const BULK_ISSUES_SHOWN = 20;

async function loadBulkSummary(
  db: Executor,
  origin: string,
  bulkActionId: BulkActionId,
  projectKey: (typeof projects.$inferSelect)['key'],
): Promise<{ count: number; phrases: string[]; issues: BulkIssueLine[] } | null> {
  const [row] = await db
    .select({ phrases: bulkActions.phrases, items: bulkActions.items })
    .from(bulkActions)
    .where(eq(bulkActions.id, bulkActionId));
  if (!row) return null;
  const ids = row.items.slice(0, BULK_ISSUES_SHOWN).map((item) => item.issueId);
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({ number: issues.number, title: issues.title })
          .from(issues)
          .where(inArray(issues.id, ids))
          .orderBy(asc(issues.number));
  return {
    count: row.items.length,
    phrases: row.phrases,
    issues: rows.map((issue) => ({
      key: formatIssueKey({ projectKey, number: issue.number }),
      title: issue.title,
      url: `${origin}${issuePath({ projectKey, number: issue.number })}`,
    })),
  };
}

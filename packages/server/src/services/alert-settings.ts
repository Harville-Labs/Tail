import {
  type Actor,
  AlertDelivery,
  AlertLevel,
  DEFAULT_ALERT_LEVEL,
  DigestHour,
  type IssueId,
  type ProjectId,
  TimeZone,
  type UserId,
} from '@tail/domain';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import {
  alertPreferences,
  comments,
  issueSubscriptions,
  issues,
  memberships,
  projectAlertSettings,
  projects,
  user,
} from '../db/schema/index.ts';
import { DEFAULT_DIGEST_HOUR, DEFAULT_TIME_ZONE } from '../mail/email.ts';
import { DEFAULT_DELIVERY } from '../mail/facts.ts';
import { unsubscribeTokens } from '../mail/unsubscribe.ts';
import {
  authorize,
  issueProjectId,
  requireUser,
  requireWriteScope,
  type ServiceContext,
} from './context.ts';
import { parseInput } from './errors.ts';

export const AlertPreferencesInput = z.object({
  level: AlertLevel,
  delivery: AlertDelivery,
  digestHour: z.coerce.number().pipe(DigestHour),
  timeZone: TimeZone,
});

export const ProjectAlertInput = z.object({
  level: AlertLevel.nullable().optional(),
  watching: z.boolean().optional(),
});

export type ProjectAlertView = {
  projectId: ProjectId;
  key: string;
  name: string;
  level: AlertLevel | null;
  watching: boolean;
};

export type AlertPreferencesView = z.output<typeof AlertPreferencesInput> & {
  mailEnabled: boolean;
  projects: ProjectAlertView[];
};

/** Whether a user hears about an issue, and why: their own Watch or Mute, or taking part in it. */
export type IssueWatchState = 'watching' | 'muted' | 'participating' | 'not_watching';

export function alertSettingsService(ctx: ServiceContext) {
  const { db } = ctx;
  const tokens = unsubscribeTokens(ctx.config.secretKey);

  async function upsertPreferences(
    userId: UserId,
    values: Partial<z.output<typeof AlertPreferencesInput>>,
  ) {
    await db
      .insert(alertPreferences)
      .values({
        userId,
        level: values.level ?? DEFAULT_ALERT_LEVEL,
        delivery: values.delivery ?? DEFAULT_DELIVERY,
        digestHour: values.digestHour ?? DEFAULT_DIGEST_HOUR,
        timeZone: values.timeZone ?? DEFAULT_TIME_ZONE,
      })
      .onConflictDoUpdate({ target: alertPreferences.userId, set: values });
  }

  return {
    async get(actor: Actor): Promise<AlertPreferencesView> {
      const me = requireUser(actor, 'read email alert settings');
      const [prefs] = await db
        .select()
        .from(alertPreferences)
        .where(eq(alertPreferences.userId, me.userId));
      const rows = await db
        .select({
          projectId: projects.id,
          key: projects.key,
          name: projects.name,
          level: projectAlertSettings.level,
          watching: projectAlertSettings.watching,
        })
        .from(memberships)
        .innerJoin(projects, eq(projects.id, memberships.projectId))
        .leftJoin(
          projectAlertSettings,
          and(
            eq(projectAlertSettings.projectId, memberships.projectId),
            eq(projectAlertSettings.userId, me.userId),
          ),
        )
        .where(and(eq(memberships.userId, me.userId), isNull(projects.archivedAt)))
        .orderBy(asc(projects.name));
      return {
        mailEnabled: ctx.config.mail !== null,
        level: prefs?.level ?? DEFAULT_ALERT_LEVEL,
        delivery: prefs?.delivery ?? DEFAULT_DELIVERY,
        digestHour: prefs?.digestHour ?? DEFAULT_DIGEST_HOUR,
        timeZone: prefs?.timeZone ?? DEFAULT_TIME_ZONE,
        projects: rows.map((row) => ({ ...row, watching: row.watching ?? false })),
      };
    },

    async update(actor: Actor, input: z.input<typeof AlertPreferencesInput>): Promise<void> {
      const me = requireUser(actor, 'change email alert settings');
      requireWriteScope(me, 'change email alert settings');
      await upsertPreferences(me.userId, parseInput(AlertPreferencesInput, input));
    },

    async setProject(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ProjectAlertInput>,
    ): Promise<void> {
      const me = requireUser(actor, 'change email alert settings');
      requireWriteScope(me, 'change email alert settings');
      await authorize(db, actor, projectId, 'issue.read');
      const data = parseInput(ProjectAlertInput, input);
      const set = {
        ...(data.level !== undefined && { level: data.level }),
        ...(data.watching !== undefined && { watching: data.watching }),
      };
      await db
        .insert(projectAlertSettings)
        .values({ userId: me.userId, projectId, level: null, watching: false, ...set })
        .onConflictDoUpdate({
          target: [projectAlertSettings.userId, projectAlertSettings.projectId],
          set,
        });
    },

    async projectWatching(actor: Actor, projectId: ProjectId): Promise<boolean> {
      const me = requireUser(actor, 'watch projects');
      await authorize(db, actor, projectId, 'issue.read');
      const [row] = await db
        .select({ watching: projectAlertSettings.watching })
        .from(projectAlertSettings)
        .where(
          and(
            eq(projectAlertSettings.projectId, projectId),
            eq(projectAlertSettings.userId, me.userId),
          ),
        );
      return row?.watching ?? false;
    },

    async issueWatch(actor: Actor, issueId: IssueId): Promise<IssueWatchState> {
      const me = requireUser(actor, 'watch issues');
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      const [sub] = await db
        .select({ subscribed: issueSubscriptions.subscribed })
        .from(issueSubscriptions)
        .where(
          and(eq(issueSubscriptions.issueId, issueId), eq(issueSubscriptions.userId, me.userId)),
        );
      if (sub) return sub.subscribed ? 'watching' : 'muted';
      const [involved] = await db
        .select({ id: issues.id })
        .from(issues)
        .leftJoin(comments, and(eq(comments.issueId, issues.id), eq(comments.authorId, me.userId)))
        .where(
          and(
            eq(issues.id, issueId),
            or(
              eq(issues.reporterId, me.userId),
              eq(issues.assigneeId, me.userId),
              eq(comments.authorId, me.userId),
            ),
          ),
        )
        .limit(1);
      return involved ? 'participating' : 'not_watching';
    },

    /** Watch (true), Mute (false), or go back to the default for this issue (null). */
    async setIssueWatch(actor: Actor, issueId: IssueId, subscribed: boolean | null): Promise<void> {
      const me = requireUser(actor, 'watch issues');
      requireWriteScope(me, 'watch issues');
      await authorize(db, actor, await issueProjectId(db, issueId), 'issue.read');
      const mine = and(
        eq(issueSubscriptions.issueId, issueId),
        eq(issueSubscriptions.userId, me.userId),
      );
      if (subscribed === null) {
        await db.delete(issueSubscriptions).where(mine);
        return;
      }
      await db
        .insert(issueSubscriptions)
        .values({ userId: me.userId, issueId, subscribed })
        .onConflictDoUpdate({
          target: [issueSubscriptions.userId, issueSubscriptions.issueId],
          set: { subscribed },
        });
    },

    /** One-click unsubscribe from an alert's link: turns every email alert off. */
    async unsubscribe(token: string): Promise<boolean> {
      const userId = tokens.read(token);
      if (!userId) return false;
      const [found] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId));
      if (!found) return false;
      await upsertPreferences(userId, { level: 'off' });
      return true;
    },
  };
}

export type AlertSettingsService = ReturnType<typeof alertSettingsService>;

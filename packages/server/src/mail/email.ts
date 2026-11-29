import {
  type AlertDelivery,
  type AlertRecipient,
  type BulkActionId,
  digestDue,
  type IssueEventId,
  type UserId,
} from '@tail/domain';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../config.ts';
import type { SecretBox } from '../crypto.ts';
import type { Database, Transaction } from '../db/client.ts';
import { alertPreferences, emailAlerts, user } from '../db/schema/index.ts';
import type { JobPayload, Jobs } from '../jobs/index.ts';
import { withLease } from '../jobs/lease.ts';
import { DEFAULT_DELIVERY, loadAlertItem } from './facts.ts';
import { type Footer, type RenderedEmail, renderAlert, renderDigest } from './render.ts';
import type { Mailer, MailMessage } from './transport.ts';
import { unsubscribeTokens, unsubscribeUrl } from './unsubscribe.ts';

export const DEFAULT_DIGEST_HOUR = 8;
export const DEFAULT_TIME_ZONE = 'UTC';

/** Ten times SMTP_TIMEOUTS' longest wait, so a live lease never lapses mid-send. */
const DELIVER_LEASE = { seconds: 600, waitMs: 15_000 };

const SealedMessage = z.object({
  to: z.string().min(3),
  subject: z.string(),
  text: z.string(),
  html: z.string(),
});

export type EmailDeps = {
  db: Database;
  jobs: Pick<Jobs, 'enqueue'>;
  secrets: SecretBox;
  mailer: Mailer;
  config: Pick<Config, 'origin' | 'secretKey'>;
  now?: () => Date;
};

/**
 * Queues an account email (verification, password reset, invite). The message is sealed with
 * TAIL_SECRET_KEY because it carries a sign-in link, and pg-boss keeps job data for days.
 */
export function enqueueAccountEmail(
  jobs: Pick<Jobs, 'enqueue'>,
  secrets: SecretBox,
  to: string,
  email: RenderedEmail,
): Promise<string | null> {
  return jobs.enqueue('email.send', { sealed: secrets.seal(JSON.stringify({ to, ...email })) });
}

/**
 * Records one email alert per recipient, and queues delivery for those who want email at once.
 * A bulk action's alerts carry its id and hang on each recipient's first event of it. A rerun
 * records nothing new and queues nothing.
 */
export async function queueEmailAlerts(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  alerts: readonly (AlertRecipient & { eventId: IssueEventId })[],
  delivery: ReadonlyMap<UserId, AlertDelivery>,
  bulkActionId: BulkActionId | null = null,
): Promise<void> {
  for (const { userId, reason, eventId } of alerts) {
    const digest = (delivery.get(userId) ?? DEFAULT_DELIVERY) === 'digest';
    const [row] = await tx
      .insert(emailAlerts)
      .values({ userId, issueEventId: eventId, reason, digest, bulkActionId })
      .onConflictDoNothing()
      .returning({ id: emailAlerts.id });
    if (row && !digest) await jobs.enqueue('email.deliver', { alertId: row.id }, { tx });
  }
}

/** The email jobs: deliver one alert and send daily digests. */
export function createEmail(deps: EmailDeps) {
  const { db, jobs, mailer, config } = deps;
  const now = deps.now ?? (() => new Date());
  const tokens = unsubscribeTokens(config.secretKey);

  function footer(userId: UserId): Footer {
    return {
      preferencesUrl: `${config.origin}/settings/notifications`,
      unsubscribeUrl: unsubscribeUrl(config.origin, tokens.sign(userId)),
    };
  }

  function alertMessage(to: string, userId: UserId, email: RenderedEmail): MailMessage {
    const { unsubscribeUrl: url } = footer(userId);
    return {
      to,
      ...email,
      headers: {
        'List-Unsubscribe': `<${url}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    };
  }

  return {
    /** Holds a lease, not a row lock, across the SMTP call, so a slow server pins no connection. */
    async deliver(payload: JobPayload<'email.deliver'>): Promise<void> {
      await withLease(db, `email.deliver:${payload.alertId}`, DELIVER_LEASE, async () => {
        const [row] = await db
          .select({ alert: emailAlerts, email: user.email })
          .from(emailAlerts)
          .innerJoin(user, eq(user.id, emailAlerts.userId))
          .where(eq(emailAlerts.id, payload.alertId));
        if (!row || row.alert.sentAt) return;
        const item = await loadAlertItem(db, config.origin, row.alert);
        if (item) {
          const email = renderAlert(item, footer(row.alert.userId));
          await mailer.send({
            ...alertMessage(row.email, row.alert.userId, email),
            thread: `<issue-${item.issueId}@${new URL(config.origin).hostname}>`,
          });
        }
        await db.update(emailAlerts).set({ sentAt: now() }).where(eq(emailAlerts.id, row.alert.id));
      });
    },

    /** Runs every 15 minutes and queues a digest for each user whose hour has come today. */
    async digestTick(): Promise<void> {
      const pending = await db
        .selectDistinct({
          userId: emailAlerts.userId,
          digestHour: alertPreferences.digestHour,
          timeZone: alertPreferences.timeZone,
          lastDigestOn: alertPreferences.lastDigestOn,
        })
        .from(emailAlerts)
        .leftJoin(alertPreferences, eq(alertPreferences.userId, emailAlerts.userId))
        .where(and(eq(emailAlerts.digest, true), isNull(emailAlerts.sentAt)));
      for (const row of pending) {
        const { due, date } = digestDue(
          {
            digestHour: row.digestHour ?? DEFAULT_DIGEST_HOUR,
            timeZone: row.timeZone ?? DEFAULT_TIME_ZONE,
            lastDigestOn: row.lastDigestOn,
          },
          now(),
        );
        if (due) {
          await jobs.enqueue('email.digest', { userId: row.userId, date });
        }
      }
    },

    /** Sends one digest per user per local date, holding the user's row so two runs can't both send. */
    async digest(payload: JobPayload<'email.digest'>): Promise<void> {
      await db.transaction(async (tx) => {
        const [prefs] = await tx
          .select({ lastDigestOn: alertPreferences.lastDigestOn, email: user.email })
          .from(user)
          .leftJoin(alertPreferences, eq(alertPreferences.userId, user.id))
          .where(eq(user.id, payload.userId))
          .for('update', { of: user });
        if (!prefs || prefs.lastDigestOn === payload.date) return;
        const alerts = await tx
          .select()
          .from(emailAlerts)
          .where(
            and(
              eq(emailAlerts.userId, payload.userId),
              eq(emailAlerts.digest, true),
              isNull(emailAlerts.sentAt),
            ),
          )
          .orderBy(asc(emailAlerts.createdAt))
          .for('update');
        if (alerts.length === 0) return;
        const items = [];
        for (const alert of alerts) {
          const item = await loadAlertItem(tx, config.origin, alert);
          if (item) items.push(item);
        }
        if (items.length > 0) {
          const email = renderDigest(items, footer(payload.userId));
          await mailer.send(alertMessage(prefs.email, payload.userId, email));
        }
        const sentAt = now();
        for (const alert of alerts) {
          await tx.update(emailAlerts).set({ sentAt }).where(eq(emailAlerts.id, alert.id));
        }
        await tx
          .update(alertPreferences)
          .set({ lastDigestOn: payload.date })
          .where(eq(alertPreferences.userId, payload.userId));
      });
    },

    async send(payload: JobPayload<'email.send'>): Promise<void> {
      const message = SealedMessage.parse(JSON.parse(deps.secrets.open(payload.sealed)));
      await mailer.send(message);
    },
  };
}

export type Email = ReturnType<typeof createEmail>;

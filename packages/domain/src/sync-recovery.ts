import { z } from 'zod';
import type { SyncState } from './sync.ts';

/** Which provider issues the first poll imports: open ones, ones updated since a date, or all. */
export const IMPORT_SCOPES = ['open', 'since', 'all'] as const;
export const ImportScope = z.enum(IMPORT_SCOPES);
export type ImportScope = z.infer<typeof ImportScope>;

export type ImportRule = { scope: ImportScope; since: Date | null };

/** Whether an unlinked provider issue is brought into Tail. Linked issues always sync. */
export function shouldImport(rule: ImportRule, remote: { state: SyncState; updatedAt: Date }) {
  switch (rule.scope) {
    case 'all':
      return true;
    case 'open':
      return remote.state === 'open';
    case 'since':
      return rule.since === null || remote.updatedAt >= rule.since;
    default: {
      const _exhaustive: never = rule.scope;
      return _exhaustive;
    }
  }
}

/**
 * Where the poll's walk through the provider's issues stands. Issues are listed by update time,
 * oldest first, and each page restarts from the last update time seen (keyset paging), so an
 * issue edited mid-walk moves to the end instead of shifting others past a page boundary.
 * `page` only grows when a whole page shares one update time.
 */
export const PollCursor = z.object({
  since: z.iso.datetime().nullable(),
  page: z.number().int().min(1),
  openOnly: z.boolean(),
});
export type PollCursor = z.infer<typeof PollCursor>;

export function initialCursor(rule: ImportRule): PollCursor {
  return {
    since: rule.scope === 'since' && rule.since ? rule.since.toISOString() : null,
    page: 1,
    openOnly: rule.scope === 'open',
  };
}

/** A walk that re-reads every issue in scope, for "Full resync". */
export function fullResyncCursor(rule: ImportRule): PollCursor {
  return { ...initialCursor(rule), openOnly: false };
}

export type ListedPage = { lastUpdatedAt: Date | null; full: boolean };

/**
 * The cursor after one page. A page that is not full ends the walk: the cursor rests on the
 * newest update time seen, so an idle repository asks the same question every poll and the
 * provider can answer "not modified".
 */
export function nextCursor(
  cursor: PollCursor,
  page: ListedPage,
): { cursor: PollCursor; done: boolean } {
  const last = page.lastUpdatedAt?.toISOString() ?? cursor.since;
  if (!page.full) return { cursor: { since: last, page: 1, openOnly: false }, done: true };
  const samePage = last === cursor.since;
  return {
    cursor: { since: last, page: samePage ? cursor.page + 1 : 1, openOnly: cursor.openOnly },
    done: false,
  };
}

const MARKER = /(?:\r?\n){0,2}<!-- tail:([0-9a-f-]{36}) -->\s*$/;

/**
 * A hidden marker naming the Tail record an issue or comment was created from, so a create
 * that succeeded before a crash is found and linked instead of created twice.
 */
export function withMarker(body: string, tailId: string): string {
  return `${body}\n\n<!-- tail:${tailId} -->`;
}

export function readMarker(body: string): { body: string; tailId: string | null } {
  const found = MARKER.exec(body);
  if (!found) return { body, tailId: null };
  return { body: body.slice(0, found.index), tailId: found[1] ?? null };
}

/** How long a provider change may wait for its webhook before the poll counts it as missed. */
export const WEBHOOK_GRACE_MS = 2 * 60_000;
/** Clock difference tolerated between the provider's timestamps and Tail's. */
export const CLOCK_SKEW_MS = 60_000;

/**
 * Whether a change the poll found should already have been announced by a webhook. A change
 * from before the repository was connected never had a webhook to announce it, so the first
 * import is not evidence that webhooks are broken.
 */
export function missedByWebhook(input: {
  changedAt: Date;
  lastWebhookAt: Date | null;
  connectedAt: Date;
  now: Date;
}): boolean {
  if (input.changedAt.getTime() < input.connectedAt.getTime() + CLOCK_SKEW_MS) return false;
  if (input.now.getTime() - input.changedAt.getTime() < WEBHOOK_GRACE_MS) return false;
  if (!input.lastWebhookAt) return true;
  return input.lastWebhookAt.getTime() + CLOCK_SKEW_MS < input.changedAt.getTime();
}

export type WebhookHealth =
  | { state: 'unknown' }
  | { state: 'healthy'; lastDeliveryAt: Date }
  | { state: 'degraded'; reason: 'missed' | 'reported'; detail: string };

export function webhookHealth(input: {
  lastWebhookAt: Date | null;
  webhookMissedAt: Date | null;
  webhookProblem: string | null;
}): WebhookHealth {
  if (input.webhookProblem) {
    return { state: 'degraded', reason: 'reported', detail: input.webhookProblem };
  }
  if (input.webhookMissedAt) {
    const detail = input.lastWebhookAt
      ? 'The poll found changes no webhook announced.'
      : 'No webhook has arrived yet, and the poll found changes.';
    return { state: 'degraded', reason: 'missed', detail };
  }
  if (input.lastWebhookAt) return { state: 'healthy', lastDeliveryAt: input.lastWebhookAt };
  return { state: 'unknown' };
}

export const POLL_CRON = '*/5 * * * *';
/** While webhooks are degraded the poll is the only fast path, so it runs every minute. */
export const DEGRADED_POLL_CRON = '* * * * *';

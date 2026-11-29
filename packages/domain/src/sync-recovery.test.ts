import { describe, expect, test } from 'bun:test';
import {
  fullResyncCursor,
  initialCursor,
  missedByWebhook,
  nextCursor,
  readMarker,
  shouldImport,
  webhookHealth,
  withMarker,
} from './sync-recovery.ts';

const at = (iso: string) => new Date(iso);

describe('import scope', () => {
  test('open imports only open issues, since only recent ones, all everything', () => {
    const closed = { state: 'closed' as const, updatedAt: at('2026-01-01T00:00:00Z') };
    const open = { state: 'open' as const, updatedAt: at('2026-06-01T00:00:00Z') };
    expect(shouldImport({ scope: 'open', since: null }, closed)).toBe(false);
    expect(shouldImport({ scope: 'open', since: null }, open)).toBe(true);
    const since = { scope: 'since' as const, since: at('2026-03-01T00:00:00Z') };
    expect(shouldImport(since, closed)).toBe(false);
    expect(shouldImport(since, { ...closed, updatedAt: at('2026-03-01T00:00:00Z') })).toBe(true);
    expect(shouldImport({ scope: 'all', since: null }, closed)).toBe(true);
  });

  test('the first walk lists open issues only for the open scope and starts at the date for since', () => {
    expect(initialCursor({ scope: 'open', since: null })).toEqual({
      since: null,
      page: 1,
      openOnly: true,
    });
    expect(initialCursor({ scope: 'since', since: at('2026-03-01T00:00:00Z') })).toEqual({
      since: '2026-03-01T00:00:00.000Z',
      page: 1,
      openOnly: false,
    });
    expect(fullResyncCursor({ scope: 'open', since: null }).openOnly).toBe(false);
  });
});

describe('poll cursor', () => {
  const start = { since: null, page: 1, openOnly: true };

  test('a full page moves the cursor to the last update time seen and keeps walking', () => {
    const next = nextCursor(start, { lastUpdatedAt: at('2026-01-02T00:00:00Z'), full: true });
    expect(next).toEqual({
      cursor: { since: '2026-01-02T00:00:00.000Z', page: 1, openOnly: true },
      done: false,
    });
  });

  test('a full page that shares one update time pages forward instead of looping', () => {
    const cursor = { since: '2026-01-02T00:00:00.000Z', page: 1, openOnly: false };
    const next = nextCursor(cursor, { lastUpdatedAt: at('2026-01-02T00:00:00Z'), full: true });
    expect(next.cursor.page).toBe(2);
  });

  test('a short page ends the walk, rests on the newest time, and stops filtering to open', () => {
    expect(nextCursor(start, { lastUpdatedAt: at('2026-01-03T00:00:00Z'), full: false })).toEqual({
      cursor: { since: '2026-01-03T00:00:00.000Z', page: 1, openOnly: false },
      done: true,
    });
  });

  test('an empty page keeps the cursor where it was, so an idle poll repeats the same request', () => {
    const resting = { since: '2026-01-03T00:00:00.000Z', page: 1, openOnly: false };
    expect(nextCursor(resting, { lastUpdatedAt: null, full: false }).cursor).toEqual(resting);
  });
});

describe('marker', () => {
  const id = '0193a0d2-0000-7000-8000-000000000001';

  test('a marked body reads back as the original body and the Tail id', () => {
    expect(readMarker(withMarker('Steps\n', id))).toEqual({ body: 'Steps\n', tailId: id });
    expect(readMarker(withMarker('', id))).toEqual({ body: '', tailId: id });
  });

  test('a body without a marker is unchanged', () => {
    expect(readMarker('Mentions <!-- tail:x --> inline')).toEqual({
      body: 'Mentions <!-- tail:x --> inline',
      tailId: null,
    });
  });
});

describe('webhook health', () => {
  const now = at('2026-01-01T12:00:00Z');
  const connectedAt = at('2026-01-01T09:00:00Z');

  test("the first import's changes from before the repository was connected are not missed", () => {
    const connected = at('2026-01-01T11:59:50Z');
    const before = at('2026-01-01T08:00:00Z');
    expect(
      missedByWebhook({ changedAt: before, lastWebhookAt: null, connectedAt: connected, now }),
    ).toBe(false);
    expect(missedByWebhook({ changedAt: before, lastWebhookAt: null, connectedAt, now })).toBe(
      false,
    );
  });

  test('a change is missed only after the grace period and when no later webhook came', () => {
    const changedAt = at('2026-01-01T11:50:00Z');
    expect(missedByWebhook({ changedAt, lastWebhookAt: null, connectedAt, now })).toBe(true);
    expect(
      missedByWebhook({ changedAt, lastWebhookAt: at('2026-01-01T11:50:30Z'), connectedAt, now }),
    ).toBe(false);
    expect(
      missedByWebhook({ changedAt, lastWebhookAt: at('2026-01-01T11:40:00Z'), connectedAt, now }),
    ).toBe(true);
    expect(
      missedByWebhook({
        changedAt: at('2026-01-01T11:59:00Z'),
        lastWebhookAt: null,
        connectedAt,
        now,
      }),
    ).toBe(false);
  });

  test('a provider-reported problem outranks a missed change, and a delivery means healthy', () => {
    const lastWebhookAt = at('2026-01-01T11:00:00Z');
    expect(
      webhookHealth({
        lastWebhookAt,
        webhookMissedAt: now,
        webhookProblem: 'The webhook is disabled.',
      }),
    ).toEqual({ state: 'degraded', reason: 'reported', detail: 'The webhook is disabled.' });
    expect(webhookHealth({ lastWebhookAt, webhookMissedAt: now, webhookProblem: null }).state).toBe(
      'degraded',
    );
    expect(webhookHealth({ lastWebhookAt, webhookMissedAt: null, webhookProblem: null })).toEqual({
      state: 'healthy',
      lastDeliveryAt: lastWebhookAt,
    });
    expect(
      webhookHealth({ lastWebhookAt: null, webhookMissedAt: null, webhookProblem: null }),
    ).toEqual({
      state: 'unknown',
    });
  });
});

import { describe, expect, test } from 'bun:test';
import { budgetText, webhookNotice } from './integrations.ts';

const now = new Date('2026-11-29T12:00:00Z');

describe('integration notices', () => {
  test('degraded webhooks say why, that polling sped up, and how to fix it', () => {
    const notice = webhookNotice(
      { state: 'degraded', reason: 'reported', detail: 'The webhook is turned off on GitHub.' },
      'github',
      now,
    );
    expect(notice.tone).toBe('warning');
    expect(notice.text).toContain('turned off');
    expect(notice.text).toContain('every minute');
    expect(notice.steps.length).toBeGreaterThan(0);
  });

  test('healthy webhooks show the last delivery and no steps', () => {
    const notice = webhookNotice(
      { state: 'healthy', lastDeliveryAt: new Date('2026-11-29T11:57:00Z') },
      'gitlab',
      now,
    );
    expect(notice).toEqual({
      tone: 'success',
      text: 'Webhooks are arriving. Last delivery 3 minutes ago.',
      steps: [],
    });
  });

  test('the budget reads as requests left and when it resets', () => {
    expect(budgetText({ limit: 5000, remaining: 4812, resetAt: '2026-11-29T12:12:00Z' }, now)).toBe(
      '4,812 of 5,000 API requests left, resets in 12 minutes.',
    );
    expect(budgetText(null, now)).toBeNull();
  });
});

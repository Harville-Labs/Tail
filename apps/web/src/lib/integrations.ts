import type { WebhookHealth } from '@tail/domain';
import { formatRelative } from '#lib/issues.ts';

export type ProviderName = 'github' | 'gitlab';

export type Notice = { tone: 'success' | 'warning' | 'neutral'; text: string; steps: string[] };

const FIX_STEPS: Record<ProviderName, string[]> = {
  github: [
    'On GitHub, open the repository’s Settings → Webhooks and find the webhook whose payload URL is the one below.',
    'If it is missing, add it with the URL and secret below, content type application/json, and the Issues, Issue comments, and Pull requests events.',
    'If it shows failed deliveries, fix what the response says (usually the URL or a firewall), then use Redeliver on the failed ones.',
  ],
  gitlab: [
    'On GitLab, open the project’s Settings → Webhooks and find the webhook with the URL below.',
    'If it is missing, add it with the URL and the secret below as the secret token, with Issues, Comments, and Merge request events.',
    'If GitLab shows it as disabled, fix what its recent events say, then use Test → Issue events to re-enable it.',
  ],
};

/** What the integrations page says about webhooks, with fix steps when they are not arriving. */
export function webhookNotice(health: WebhookHealth, provider: ProviderName, now: Date): Notice {
  switch (health.state) {
    case 'healthy':
      return {
        tone: 'success',
        text: `Webhooks are arriving. Last delivery ${formatRelative(health.lastDeliveryAt, now)}.`,
        steps: [],
      };
    case 'unknown':
      return {
        tone: 'neutral',
        text: 'No webhook has arrived yet. Changes still sync through the poll every 5 minutes.',
        steps: [],
      };
    case 'degraded':
      return {
        tone: 'warning',
        text: `Webhooks are not arriving: ${health.detail} Tail polls every minute until one does.`,
        steps: FIX_STEPS[provider],
      };
    default: {
      const _exhaustive: never = health;
      return _exhaustive;
    }
  }
}

export type RateLimitView = { limit: number; remaining: number; resetAt: string };

/** "4,812 of 5,000 API requests left, resets in 12 minutes", or null before the first call. */
export function budgetText(rateLimit: RateLimitView | null, now: Date): string | null {
  if (!rateLimit) return null;
  const count = new Intl.NumberFormat('en');
  const resetAt = new Date(rateLimit.resetAt);
  const resets = resetAt > now ? `resets ${formatRelative(resetAt, now)}` : 'reset since';
  return `${count.format(rateLimit.remaining)} of ${count.format(rateLimit.limit)} API requests left, ${resets}.`;
}

export const IMPORT_SCOPE_OPTIONS = [
  { value: 'open', label: 'Open issues only' },
  { value: 'since', label: 'Issues updated since a date' },
  { value: 'all', label: 'All issues, open and closed' },
] as const;

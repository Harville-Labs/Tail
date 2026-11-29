import { z } from 'zod';

const DISCORD_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'canary.discord.com',
  'ptb.discord.com',
]);
const WEBHOOK_PATH = /^\/api(?:\/v\d+)?\/webhooks\/(\d{17,20})\/([A-Za-z0-9_-]{20,100})\/?$/;

export type DiscordWebhook = { id: string; token: string };

/** The id and token of a Discord channel webhook URL, or null for anything else. */
export function parseDiscordWebhookUrl(value: string): DiscordWebhook | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!DISCORD_HOSTS.has(url.hostname)) return null;
  const match = WEBHOOK_PATH.exec(url.pathname);
  if (!match?.[1] || !match[2]) return null;
  return { id: match[1], token: match[2] };
}

/**
 * A Discord webhook URL in one canonical form on discord.com, with its id. The id is not
 * secret and tells channels apart in settings; the token in the URL is.
 */
export const DiscordWebhookUrl = z.string().transform((value, ctx) => {
  const webhook = parseDiscordWebhookUrl(value);
  if (!webhook) {
    ctx.addIssue({
      code: 'custom',
      message:
        'must be a Discord webhook URL like https://discord.com/api/webhooks/123/abc. In Discord, open the channel’s settings, then Integrations → Webhooks → Copy Webhook URL.',
    });
    return z.NEVER;
  }
  return {
    id: webhook.id,
    url: `https://discord.com/api/webhooks/${webhook.id}/${webhook.token}`,
  };
});

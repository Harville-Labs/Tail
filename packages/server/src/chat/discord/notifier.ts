import { z } from 'zod';
import { CHAT_CALL_TIMEOUT_MS, type ChatNotifier, type ChatTarget } from '../types.ts';
import { notificationEmbed } from './embed.ts';
import { parseDiscordWebhookUrl } from './webhook-url.ts';

const UNKNOWN_MESSAGE = 10008;

const DiscordError = z.object({ code: z.number().optional(), message: z.string().optional() });
const PostedMessage = z.object({ id: z.string().min(1) });

export type DiscordApiOptions = { apiUrl: string; fetch: typeof fetch };

function webhookOf(target: ChatTarget) {
  const webhook = target.webhookUrl ? parseDiscordWebhookUrl(target.webhookUrl) : null;
  if (!webhook) {
    throw new Error(
      'This Discord channel has no valid webhook URL. Remove it in the project notification settings and add it again.',
    );
  }
  return webhook;
}

async function discordError(response: Response) {
  const parsed = DiscordError.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data : {};
}

function failure(response: Response, { code, message }: z.infer<typeof DiscordError>): Error {
  const detail = `Discord answered ${response.status}${code ? ` (code ${code})` : ''}${message ? `: ${message}` : ''}.`;
  if (response.status === 401 || response.status === 404) {
    return new Error(
      `${detail} The webhook was probably deleted in Discord. Remove this channel in the project notification settings and add a new webhook URL.`,
    );
  }
  return new Error(detail);
}

/**
 * Posts through a channel webhook with `?wait=true`, which returns the message id, and edits
 * that message in place. The webhook URL is never logged; it carries the webhook's token.
 */
export function discordNotifier(options: DiscordApiOptions): ChatNotifier {
  const endpoint = (path: string) => new URL(path, options.apiUrl);
  const send = (method: 'POST' | 'PATCH', url: URL, body: unknown) =>
    options.fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CHAT_CALL_TIMEOUT_MS),
    });

  return {
    async post(target, message) {
      const { id, token } = webhookOf(target);
      const url = endpoint(`webhooks/${id}/${token}`);
      url.searchParams.set('wait', 'true');
      const response = await send('POST', url, notificationEmbed(message));
      if (!response.ok) throw failure(response, await discordError(response));
      const posted = PostedMessage.safeParse(await response.json());
      if (!posted.success) throw new Error('Discord accepted the message but returned no id.');
      return { externalMessageId: posted.data.id };
    },
    async update(target, externalMessageId, message) {
      const { id, token } = webhookOf(target);
      const url = endpoint(
        `webhooks/${id}/${token}/messages/${encodeURIComponent(externalMessageId)}`,
      );
      const response = await send('PATCH', url, notificationEmbed(message));
      if (response.ok) return 'updated';
      const error = await discordError(response);
      if (response.status === 404 && error.code === UNKNOWN_MESSAGE) return 'missing';
      throw failure(response, error);
    },
  };
}

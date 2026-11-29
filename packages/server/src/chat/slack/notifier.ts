import { ErrorCode } from '@slack/web-api';
import type { ChatNotifier, ChatTarget } from '../types.ts';
import { notificationBlocks } from './blocks.ts';
import type { SlackApi } from './client.ts';

function slackTarget(target: ChatTarget) {
  if (!target.botToken || !target.channelId) {
    throw new Error(
      'This Slack channel has no bot token or channel ID. Reconnect the workspace in the project notification settings.',
    );
  }
  return { token: target.botToken, channel: target.channelId };
}

function isMissingMessage(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === ErrorCode.PlatformError &&
    'data' in error &&
    (error.data as { error?: string }).error === 'message_not_found'
  );
}

/** Posts with `chat.postMessage` and edits in place with `chat.update`. The message ID is its ts. */
export function slackNotifier(api: SlackApi): ChatNotifier {
  return {
    async post(target, message) {
      const { token, channel } = slackTarget(target);
      const result = await api.client(token).chat.postMessage({
        channel,
        ...notificationBlocks(message),
        unfurl_links: false,
        unfurl_media: false,
      });
      if (!result.ts) throw new Error('Slack accepted the message but returned no ts.');
      return { externalMessageId: result.ts };
    },
    async update(target, externalMessageId, message) {
      const { token, channel } = slackTarget(target);
      try {
        await api.client(token).chat.update({
          channel,
          ts: externalMessageId,
          ...notificationBlocks(message),
        });
        return 'updated';
      } catch (error) {
        if (isMissingMessage(error)) return 'missing';
        throw error;
      }
    },
  };
}

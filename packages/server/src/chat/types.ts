import type { ChatProvider, NotificationMessage } from '@tail/domain';

/** The longest one chat provider call may take. notify.ts leases each channel for longer. */
export const CHAT_CALL_TIMEOUT_MS = 30_000;

/** Where a notification goes: a Slack channel with its bot token, or a Discord webhook URL. */
export type ChatTarget = {
  channelId: string | null;
  botToken: string | null;
  webhookUrl: string | null;
};

/** Posts and edits one provider's messages. `update` reports a message deleted in chat. */
export type ChatNotifier = {
  post(target: ChatTarget, message: NotificationMessage): Promise<{ externalMessageId: string }>;
  update(
    target: ChatTarget,
    externalMessageId: string,
    message: NotificationMessage,
  ): Promise<'updated' | 'missing'>;
};

export type ChatNotifiers = Partial<Record<ChatProvider, ChatNotifier>>;

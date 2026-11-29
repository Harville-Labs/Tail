import { z } from 'zod';

export const CHAT_PROVIDERS = ['slack', 'discord'] as const;
export const ChatProvider = z.enum(CHAT_PROVIDERS);
export type ChatProvider = z.infer<typeof ChatProvider>;

export const NOTIFICATION_EVENTS = [
  'issue.created',
  'issue.created_from_intake',
  'issue.status_changed',
  'issue.synced',
  'comment.created',
] as const;
export const NotificationEvent = z.enum(NOTIFICATION_EVENTS);
export type NotificationEvent = z.infer<typeof NotificationEvent>;

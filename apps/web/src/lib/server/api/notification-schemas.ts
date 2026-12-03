import { InboxReason, IssueId, NotificationId } from '@tail/domain';
import { MarkInboxReadInput } from '@tail/server';
import { z } from 'zod';
import 'zod-openapi';

export const Timestamp = z.iso.datetime();

export const Notification = z
  .object({
    id: NotificationId,
    reason: InboxReason.meta({ description: 'Why you got it.' }),
    readAt: Timestamp.nullable(),
    createdAt: Timestamp,
    actor: z.string().meta({ description: 'Who made the change, as a display name.' }),
    summary: z.string().meta({
      description: 'What happened, as a phrase after the actor’s name.',
      example: 'assigned it to you',
    }),
    issue: z.object({
      id: IssueId,
      key: z.string().meta({ example: 'TAIL-12' }),
      number: z.number().int(),
      title: z.string(),
      projectKey: z.string(),
      projectName: z.string(),
    }),
  })
  .meta({ id: 'Notification', description: 'One inbox entry: an issue event that concerns you.' });

export const NotificationPage = z.object({
  notifications: z.array(Notification),
  nextCursor: NotificationId.nullable().meta({
    description: 'Pass as `cursor` to get the next page; null on the last page.',
  }),
});

export const MarkNotificationsReadBody = MarkInboxReadInput.meta({
  id: 'MarkNotificationsRead',
  description: 'Send exactly one of `ids`, `issueId`, or `all: true`.',
});
export const MarkedRead = z.object({
  updated: z.number().int().meta({ description: 'How many unread entries are now read.' }),
});

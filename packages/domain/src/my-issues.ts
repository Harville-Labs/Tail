import { z } from 'zod';

export const MY_ISSUE_VIEWS = ['assigned', 'reported', 'subscribed', 'recent'] as const;
export const MyIssueView = z.enum(MY_ISSUE_VIEWS);
export type MyIssueView = z.infer<typeof MyIssueView>;

export const MY_ISSUE_VIEW_LABELS: Record<MyIssueView, string> = {
  assigned: 'Assigned to me',
  reported: 'Reported by me',
  subscribed: 'Subscribed',
  recent: 'Recently updated',
};

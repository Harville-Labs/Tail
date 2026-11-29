import { isTyping, type KeyInput } from './shortcuts.ts';

export type InboxEntry = {
  id: string;
  reason: string;
  readAt: Date | null;
  createdAt: Date;
  actor: string;
  summary: string;
  issue: { id: string; key: string; title: string; projectName: string };
};

export type InboxGroup<E extends InboxEntry = InboxEntry> = {
  issue: E['issue'];
  entries: E[];
  unread: number;
  latest: Date;
};

/** Groups entries by issue, keeping newest-first order of each issue's latest entry. */
export function groupByIssue<E extends InboxEntry>(entries: readonly E[]): InboxGroup<E>[] {
  const groups = new Map<string, InboxGroup<E>>();
  for (const entry of entries) {
    const group = groups.get(entry.issue.id);
    if (group) {
      group.entries.push(entry);
      if (!entry.readAt) group.unread += 1;
      continue;
    }
    groups.set(entry.issue.id, {
      issue: entry.issue,
      entries: [entry],
      unread: entry.readAt ? 0 : 1,
      latest: entry.createdAt,
    });
  }
  return [...groups.values()].sort((a, b) => b.latest.getTime() - a.latest.getTime());
}

export type InboxCommand = 'next' | 'previous' | 'open' | 'archive' | 'read-all';

/** The inbox page's own keys: j and k move, Enter opens, e archives, Shift+I marks all read. */
export function inboxCommand(event: KeyInput & { shiftKey: boolean }): InboxCommand | null {
  if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return null;
  if (event.shiftKey && event.key.toLowerCase() === 'i') return 'read-all';
  if (event.shiftKey) return null;
  switch (event.key) {
    case 'j':
      return 'next';
    case 'k':
      return 'previous';
    case 'Enter':
      return 'open';
    case 'e':
      return 'archive';
    default:
      return null;
  }
}

/** The inbox page's keys, for the shortcuts dialog. */
export const INBOX_SHORTCUTS = [
  { keys: ['J'], label: 'Inbox: next issue' },
  { keys: ['K'], label: 'Inbox: previous issue' },
  { keys: ['Enter'], label: 'Inbox: open the issue and mark it read' },
  { keys: ['E'], label: 'Inbox: archive the issue' },
  { keys: ['Shift', 'I'], label: 'Inbox: mark all read' },
];

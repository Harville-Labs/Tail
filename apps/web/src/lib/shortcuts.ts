export type ShortcutAction =
  | 'new-issue'
  | 'search'
  | 'help'
  | 'inbox'
  | 'my-issues'
  | 'list'
  | 'board'
  | 'triage';

export type Shortcut = { keys: string[]; action: ShortcutAction; label: string };

/** A key combination and what it does, as the shortcuts dialog lists it. */
export type ShortcutHint = { keys: string[]; label: string };

/** Single-key shortcuts; `g` then a letter navigates. */
export const SHORTCUTS: Shortcut[] = [
  { keys: ['c'], action: 'new-issue', label: 'New issue' },
  { keys: ['/'], action: 'search', label: 'Search issues' },
  { keys: ['?'], action: 'help', label: 'Show keyboard shortcuts' },
  { keys: ['g', 'n'], action: 'inbox', label: 'Inbox' },
  { keys: ['g', 'm'], action: 'my-issues', label: 'My issues' },
  { keys: ['g', 'i'], action: 'list', label: 'Issue list' },
  { keys: ['g', 'b'], action: 'board', label: 'Board' },
  { keys: ['g', 't'], action: 'triage', label: 'Triage' },
];

export type KeyInput = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  target: {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (s: string) => unknown;
  } | null;
};

export function isTyping(target: KeyInput['target']): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return Boolean(target.closest?.('[role="dialog"], [role="menu"], [role="listbox"]'));
}

/**
 * Feeds one keydown into the shortcut matcher. Returns the action to run, if any, and the
 * pending prefix (`g`) for the next key.
 */
export function matchShortcut(
  event: KeyInput,
  pending: string | null,
): { action: ShortcutAction | null; pending: string | null } {
  if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) {
    return { action: null, pending: null };
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.key === '?') return { action: 'help', pending: null };
  const sequence = pending ? [pending, key] : [key];
  const hit = SHORTCUTS.find((s) => s.keys.join(' ') === sequence.join(' '));
  if (hit) return { action: hit.action, pending: null };
  const prefix = SHORTCUTS.some((s) => s.keys.length > 1 && s.keys[0] === key);
  return { action: null, pending: !pending && prefix ? key : null };
}

const ISSUE_SHORTCUTS: ShortcutHint[] = [
  { keys: ['Esc'], label: 'Back to the list' },
  { keys: ['Shift', 'P'], label: 'Set the parent' },
];

/** Whether a keydown on an issue's page asks to go back to the list: Esc outside a field. */
export function isBackKey(event: KeyInput & { shiftKey: boolean }): boolean {
  return (
    event.key === 'Escape' &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !isTyping(event.target)
  );
}

/** Whether a keydown on an issue's page asks to set its parent: Shift+P outside a field. */
export function isSetParentKey(event: KeyInput & { shiftKey: boolean }): boolean {
  return (
    event.shiftKey &&
    event.key.toLowerCase() === 'p' &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !isTyping(event.target)
  );
}

const LIST_SHORTCUTS: ShortcutHint[] = [
  { keys: ['X'], label: 'Select or deselect the focused issue' },
  { keys: ['Shift', 'X'], label: 'Extend the selection to here' },
  { keys: ['Esc'], label: 'Clear the selection' },
];

const BOARD_SHORTCUTS: ShortcutHint[] = [
  { keys: ['Shift', '←'], label: 'Move the focused card left' },
  { keys: ['Shift', '→'], label: 'Move the focused card right' },
];

const INBOX_SHORTCUTS: ShortcutHint[] = [
  { keys: ['J'], label: 'Next issue' },
  { keys: ['K'], label: 'Previous issue' },
  { keys: ['Enter'], label: 'Open the issue and mark it read' },
  { keys: ['E'], label: 'Archive the issue' },
  { keys: ['Shift', 'I'], label: 'Mark all read' },
];

/** Every shortcut, grouped by where it works, in the order the shortcuts dialog shows them. */
export const SHORTCUT_GROUPS: { title: string; shortcuts: ShortcutHint[] }[] = [
  { title: 'General', shortcuts: SHORTCUTS.filter((s) => s.keys[0] !== 'g') },
  { title: 'Go to', shortcuts: SHORTCUTS.filter((s) => s.keys[0] === 'g') },
  { title: 'Issue list', shortcuts: LIST_SHORTCUTS },
  { title: 'Issue page', shortcuts: ISSUE_SHORTCUTS },
  { title: 'Board', shortcuts: BOARD_SHORTCUTS },
  { title: 'Inbox', shortcuts: INBOX_SHORTCUTS },
];

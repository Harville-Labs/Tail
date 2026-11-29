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

/** Single-key shortcuts; `g` then a letter navigates. */
export const SHORTCUTS: Shortcut[] = [
  { keys: ['c'], action: 'new-issue', label: 'New issue' },
  { keys: ['/'], action: 'search', label: 'Search issues' },
  { keys: ['g', 'n'], action: 'inbox', label: 'Go to inbox' },
  { keys: ['g', 'm'], action: 'my-issues', label: 'Go to My issues' },
  { keys: ['g', 'i'], action: 'list', label: 'Go to issue list' },
  { keys: ['g', 'b'], action: 'board', label: 'Go to board' },
  { keys: ['g', 't'], action: 'triage', label: 'Go to triage' },
  { keys: ['?'], action: 'help', label: 'Show keyboard shortcuts' },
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

/** Shortcuts on an issue's page. */
export const ISSUE_SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['Shift', 'P'], label: 'Set the parent (on an issue page)' },
];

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

/** Selection shortcuts on the issue list. */
export const LIST_SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['X'], label: 'Select or deselect the focused issue (on the issue list)' },
  {
    keys: ['Shift', 'X'],
    label: 'Select every issue from the last one you chose to the focused one',
  },
  { keys: ['Esc'], label: 'Clear the selection' },
];

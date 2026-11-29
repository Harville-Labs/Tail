import { z } from 'zod';

/** The SSE endpoint that streams issue changes the signed-in user may see. */
export const LIVE_PATH = '/live';

const Change = z.object({
  projectId: z.string(),
  issueId: z.string().nullable(),
  /** A bulk action's issues; a change with these leaves the project's statuses alone. */
  issueIds: z.array(z.string()).optional(),
});
export type LiveChange = z.infer<typeof Change>;

/** The `depends` key of loads that show a project's issues: list, board, and triage. */
export const projectKey = (projectId: string) => `tail:project:${projectId}`;
/** The `depends` key of the project layout's load, which holds the project's statuses and milestones. */
export const statusesKey = (projectId: string) => `tail:statuses:${projectId}`;
/** The `depends` key of an issue page's load. */
export const issueKey = (issueId: string) => `tail:issue:${issueId}`;
/** The `depends` key of loads that show the signed-in user's inbox or its unread count. */
export const INBOX_KEY = 'tail:inbox';

export function changeKeys(change: LiveChange): string[] {
  const project = projectKey(change.projectId);
  if (change.issueIds) return [project, ...change.issueIds.map(issueKey)];
  return change.issueId === null
    ? [project, statusesKey(change.projectId)]
    : [project, issueKey(change.issueId)];
}

export function parseChange(data: string): LiveChange | null {
  try {
    const parsed = Change.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;

/** Exponential backoff from 1 s to 30 s, jittered by up to half, so replicas aren't stampeded. */
export function reconnectDelay(attempt: number, random: number): number {
  const ceiling = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** attempt);
  return Math.round(ceiling * (0.5 + random / 2));
}

export type LiveHandlers = {
  change(change: LiveChange): void;
  /** The signed-in user's inbox changed. */
  inbox(): void;
  /** Called when changes may have been missed: after a reconnect, or when the server says so. */
  resync(): void;
};

/**
 * Keeps an EventSource open to LIVE_PATH, reconnecting with backoff whenever it drops. Returns
 * a function that closes it for good.
 */
export function connectLive(handlers: LiveHandlers): () => void {
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let connectedBefore = false;
  let closed = false;

  function open() {
    source = new EventSource(LIVE_PATH);
    source.addEventListener('ready', () => {
      if (connectedBefore) handlers.resync();
      connectedBefore = true;
      attempt = 0;
    });
    source.addEventListener('change', (event) => {
      const change = parseChange(event.data);
      if (change) handlers.change(change);
    });
    source.addEventListener('inbox', () => handlers.inbox());
    source.addEventListener('resync', () => handlers.resync());
    source.onerror = () => {
      source?.close();
      source = null;
      if (closed) return;
      timer = setTimeout(open, reconnectDelay(attempt, Math.random()));
      attempt += 1;
    };
  }

  open();
  return () => {
    closed = true;
    clearTimeout(timer);
    source?.close();
  };
}

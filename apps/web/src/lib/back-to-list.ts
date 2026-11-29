/** Where "back" goes from an issue: the last list-like page you were on, and what to call it. */
export type BackTarget = { href: string; label: string };

const ISSUE_PAGE = /^\/projects\/[A-Z]+\/issues\/\d+\/?$/;

/** Pages that list issues, in the order they are matched, with the label "back" uses for them. */
const PLACES: { pattern: RegExp; label: string }[] = [
  { pattern: /^\/projects\/[A-Z]+\/board\/?$/, label: 'Board' },
  { pattern: /^\/projects\/[A-Z]+\/triage\/?$/, label: 'Triage' },
  { pattern: /^\/projects\/[A-Z]+\/milestones\/[^/]+\/?$/, label: 'Milestone' },
  { pattern: /^\/projects\/[A-Z]+\/cycles\/[^/]+\/?$/, label: 'Cycle' },
  { pattern: /^\/projects\/[A-Z]+\/?$/, label: 'Issues' },
  { pattern: /^\/my-issues(\/[a-z-]+)?\/?$/, label: 'My issues' },
  { pattern: /^\/inbox\/?$/, label: 'Inbox' },
];

/** Whether a path is a page "back" should return to from an issue. */
export function isListPage(pathname: string): boolean {
  return !ISSUE_PAGE.test(pathname) && PLACES.some((place) => place.pattern.test(pathname));
}

/**
 * Where "back" leads from an issue in `projectKey`. `last` is the last list page visited (path
 * and query), if any. Without one, it is the project's issue list.
 */
export function backTarget(last: string | null, projectKey: string): BackTarget {
  const fallback = { href: `/projects/${projectKey}`, label: 'Issues' };
  if (!last?.startsWith('/')) return fallback;
  const pathname = last.split(/[?#]/)[0] ?? '';
  const place = PLACES.find((candidate) => candidate.pattern.test(pathname));
  if (!place || ISSUE_PAGE.test(pathname)) return fallback;
  const inProject = pathname.match(/^\/projects\/([A-Z]+)/)?.[1];
  if (inProject && inProject !== projectKey) return fallback;
  return { href: last, label: place.label };
}

export const BACK_STORAGE_KEY = 'tail:back-to-list';

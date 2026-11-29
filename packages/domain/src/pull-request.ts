import { z } from 'zod';
import { ISSUE_STATUSES, type IssueStatus, isClosed } from './issue.ts';

export const PULL_REQUEST_STATES = ['open', 'draft', 'merged', 'closed'] as const;
export const PullRequestState = z.enum(PULL_REQUEST_STATES);
export type PullRequestState = z.infer<typeof PullRequestState>;

/** What a linked pull or merge request says about one issue. */
export type PullRequestLink = { state: PullRequestState; closes: boolean };

const rank = (status: IssueStatus) => ISSUE_STATUSES.indexOf(status);

/**
 * The status a pull request moves its issue to when the link is new or changed, or null for no
 * move. A ready pull request moves an open issue up to `in_review`; merging one that closes the
 * issue moves it to `done`. It never moves an issue backwards or out of a closed state, and an
 * unchanged link moves nothing, so a replayed event or a status someone set by hand stays put.
 */
export function statusFromPullRequest(
  status: IssueStatus,
  previous: PullRequestLink | null,
  next: PullRequestLink,
): IssueStatus | null {
  if (previous && previous.state === next.state && previous.closes === next.closes) return null;
  if (isClosed(status)) return null;
  if (next.state === 'merged' && next.closes) return 'done';
  if (next.state === 'open' && rank(status) < rank('in_review')) return 'in_review';
  return null;
}

/**
 * How a provider spells "this pull request closes that issue". `keywords` are lowercase.
 * `case: 'any'` matches them in any case (GitHub); `'first-letter'` lets only the first letter be
 * uppercase (GitLab's `[Cc]loses`). `lists` accepts several references after one keyword, with
 * an optional "issue" before each (`Closes issue #1, #2 and #3`, GitLab only).
 */
export type ClosingSyntax = {
  keywords: readonly string[];
  case: 'any' | 'first-letter';
  lists: boolean;
};

export type PullRequestText = { title: string; body: string; sourceBranch: string };

export type ReferenceScope = {
  /** The repository the pull request belongs to, as `owner/name` or a GitLab path. */
  repo: string;
  /** The web URL an issue number is appended to, like `https://github.com/acme/app/issues/`. */
  issueUrlPrefix: string;
  /** The key of the Tail project the integration belongs to. */
  projectKey: string;
};

export type Reference = { number: number; closes: boolean };

/** Issues a pull request refers to: provider issue numbers and Tail issue numbers. */
export type IssueReferences = { external: Reference[]; tail: Reference[] };

const NUMBER = '[1-9][0-9]{0,9}';
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

const TOKEN =
  `(?:(https?://[^\\s#()<>]+/)(${NUMBER})` +
  `|([\\w.-]+(?:/[\\w.-]+)+)?#(${NUMBER})` +
  `|([A-Z][A-Z0-9_]*)-(${NUMBER}))(?![\\w-])`;

function keywordPattern(keyword: string, mode: ClosingSyntax['case']): string {
  return [...keyword]
    .map((char, i) => {
      const lower = char.toLowerCase();
      const upper = char.toUpperCase();
      const caseless = lower === upper || (mode === 'first-letter' && i > 0);
      return caseless ? escapeRegExp(lower) : `[${lower}${upper}]`;
    })
    .join('');
}

function closingClause(syntax: ClosingSyntax): RegExp {
  const keywords = syntax.keywords.map((k) => keywordPattern(k, syntax.case)).join('|');
  const issueWord = syntax.lists ? '(?:issues? +)?' : '';
  const more = syntax.lists ? `(?:(?: *,? +and +| *,? *)${issueWord}${TOKEN})*` : '';
  return new RegExp(`(?<![\\w-])(?:${keywords}):?[ \\t]+${issueWord}${TOKEN}${more}`, 'g');
}

type Target = { kind: 'external' | 'tail'; number: number };

function resolve(match: RegExpMatchArray, scope: ReferenceScope): Target | null {
  const [, url, urlNumber, repo, hashNumber, key, keyNumber] = match;
  if (urlNumber !== undefined) {
    return url?.toLowerCase() === scope.issueUrlPrefix.toLowerCase()
      ? { kind: 'external', number: Number(urlNumber) }
      : null;
  }
  if (hashNumber !== undefined) {
    return repo === undefined || repo.toLowerCase() === scope.repo.toLowerCase()
      ? { kind: 'external', number: Number(hashNumber) }
      : null;
  }
  return key === scope.projectKey ? { kind: 'tail', number: Number(keyNumber) } : null;
}

function tailKeys(text: string, projectKey: string, flags: string): number[] {
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_])${escapeRegExp(projectKey)}-(${NUMBER})(?![0-9])`,
    flags,
  );
  return [...text.matchAll(pattern)].map((match) => Number(match[1]));
}

/**
 * Finds the issues a pull request refers to. A closing keyword in the description followed by
 * `#12`, `owner/repo#12`, the issue's URL, or a Tail key closes that issue. A Tail key such as
 * `TAIL-12` anywhere in the title or description, or in any case in the source branch, links it
 * without closing it. References to other repositories and projects are left out.
 */
export function findIssueReferences(
  text: PullRequestText,
  scope: ReferenceScope,
  syntax: ClosingSyntax,
): IssueReferences {
  const found = { external: new Map<number, boolean>(), tail: new Map<number, boolean>() };
  const add = (target: Target, closes: boolean) => {
    const seen = found[target.kind];
    seen.set(target.number, closes || (seen.get(target.number) ?? false));
  };
  const token = new RegExp(TOKEN, 'g');
  for (const [clause] of text.body.matchAll(closingClause(syntax))) {
    for (const match of clause.matchAll(token)) {
      const target = resolve(match, scope);
      if (target) add(target, true);
    }
  }
  for (const number of [
    ...tailKeys(text.title, scope.projectKey, 'g'),
    ...tailKeys(text.body, scope.projectKey, 'g'),
    ...tailKeys(text.sourceBranch, scope.projectKey, 'gi'),
  ]) {
    add({ kind: 'tail', number }, false);
  }
  const sorted = (seen: Map<number, boolean>) =>
    [...seen].map(([number, closes]) => ({ number, closes })).sort((a, b) => a.number - b.number);
  return { external: sorted(found.external), tail: sorted(found.tail) };
}

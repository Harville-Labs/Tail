import { z } from 'zod';
import {
  categoryRank,
  isClosedCategory,
  type ProjectStatus,
  type StatusRef,
  type Workflow,
} from './status.ts';

export const PULL_REQUEST_STATES = ['open', 'draft', 'merged', 'closed'] as const;
export const PullRequestState = z.enum(PULL_REQUEST_STATES);
export type PullRequestState = z.infer<typeof PullRequestState>;

/** What a linked pull or merge request says about one issue. */
export type PullRequestLink = { state: PullRequestState; closes: boolean };

/**
 * The status a pull request moves its issue to when the link is new or changed, or null for no
 * move. A ready pull request moves an open issue up to the `review` default, or the `started`
 * default when the project has no review status; merging one that closes the issue moves it to
 * the `completed` default. It never moves an issue backwards by category or out of a closed
 * category, and an unchanged link moves nothing, so a replayed event or a status someone set by
 * hand stays put.
 */
export function statusFromPullRequest(
  workflow: Workflow,
  current: StatusRef,
  previous: PullRequestLink | null,
  next: PullRequestLink,
): ProjectStatus | null {
  if (previous && previous.state === next.state && previous.closes === next.closes) return null;
  if (isClosedCategory(current.category)) return null;
  if (next.state === 'merged' && next.closes) return workflow.defaults.completed;
  if (next.state !== 'open') return null;
  const target = workflow.defaults.review ?? workflow.defaults.started;
  if (!target || categoryRank(current.category) >= categoryRank(target.category)) return null;
  return target;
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

/** A repository connected to the project, which issue references may point at. */
export type ScopeRepository<Id extends string = string> = {
  /** The integration that connects it. */
  id: Id;
  /** `owner/name`, or a GitLab path. */
  repo: string;
  /** The web URL an issue number is appended to, like `https://github.com/acme/app/issues/`. */
  issueUrlPrefix: string;
};

export type ReferenceScope<Id extends string = string> = {
  /** The repository the pull request belongs to, where a bare `#12` points. */
  home: ScopeRepository<Id>;
  /** The project's other connected repositories, named by `owner/name#12` or an issue URL. */
  others: readonly ScopeRepository<Id>[];
  /** The key of the Tail project the integrations belong to. */
  projectKey: string;
};

export type Reference = { number: number; closes: boolean };
export type ExternalReference<Id extends string = string> = Reference & { repository: Id };

/** Issues a pull request refers to: provider issues by repository, and Tail issue numbers. */
export type IssueReferences<Id extends string = string> = {
  external: ExternalReference<Id>[];
  tail: Reference[];
};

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

type Target<Id extends string> =
  | { kind: 'external'; repository: Id; number: number }
  | { kind: 'tail'; number: number };

function resolve<Id extends string>(
  match: RegExpMatchArray,
  scope: ReferenceScope<Id>,
): Target<Id> | null {
  const [, url, urlNumber, repo, hashNumber, key, keyNumber] = match;
  const repositories = [scope.home, ...scope.others];
  if (urlNumber !== undefined) {
    const prefix = url?.toLowerCase();
    const found = repositories.find((r) => r.issueUrlPrefix.toLowerCase() === prefix);
    return found ? { kind: 'external', repository: found.id, number: Number(urlNumber) } : null;
  }
  if (hashNumber !== undefined) {
    const name = repo?.toLowerCase();
    const found =
      name === undefined ? scope.home : repositories.find((r) => r.repo.toLowerCase() === name);
    return found ? { kind: 'external', repository: found.id, number: Number(hashNumber) } : null;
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
 * `#12`, `owner/repo#12`, an issue URL, or a Tail key closes that issue. `#12` means the pull
 * request's own repository; `owner/repo#12` and URLs may name any repository connected to the
 * project, so a pull request in one repository can close an issue tracked in another. A Tail
 * key such as `TAIL-12` anywhere in the title or description, or in any case in the source
 * branch, links it without closing it. References to repositories and projects outside the
 * scope are left out.
 */
export function findIssueReferences<Id extends string>(
  text: PullRequestText,
  scope: ReferenceScope<Id>,
  syntax: ClosingSyntax,
): IssueReferences<Id> {
  const external = new Map<string, ExternalReference<Id>>();
  const tail = new Map<number, boolean>();
  const add = (target: Target<Id>, closes: boolean) => {
    if (target.kind === 'tail') {
      tail.set(target.number, closes || (tail.get(target.number) ?? false));
      return;
    }
    const key = `${target.repository}#${target.number}`;
    const seen = external.get(key);
    external.set(key, {
      repository: target.repository,
      number: target.number,
      closes: closes || (seen?.closes ?? false),
    });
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
  const rank = new Map([scope.home, ...scope.others].map((r, i) => [r.id, i]));
  return {
    external: [...external.values()].sort(
      (a, b) =>
        (rank.get(a.repository) ?? 0) - (rank.get(b.repository) ?? 0) || a.number - b.number,
    ),
    tail: [...tail]
      .map(([number, closes]) => ({ number, closes }))
      .sort((a, b) => a.number - b.number),
  };
}

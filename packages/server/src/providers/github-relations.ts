import type { Octokit } from '@octokit/rest';
import { type IssueRef, issueRef, parseIssueRef, type SyncedRelations } from '@tail/domain';
import { z } from 'zod';
import { call, parse, repoParts } from './github-client.ts';
import {
  DEFAULT_BASE_URLS,
  ProviderError,
  type RelationSupport,
  type RelationsPatch,
} from './types.ts';

/** The relation fields of a GitHub issue that Tail reads. */
export const IssueRelationFields = z.object({
  id: z.number().int().optional(),
  parent_issue_url: z.string().nullable().optional(),
  issue_dependencies_summary: z.object({ total_blocked_by: z.number().int() }).nullish(),
});
export type IssueRelationFields = z.infer<typeof IssueRelationFields>;

const Linked = z.object({ id: z.number().int(), html_url: z.string() });

const API_ISSUE_URL = /\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/;
const WEB_ISSUE_URL = /\/([^/]+\/[^/]+)\/issues\/(\d+)$/;

function refFrom(url: string, pattern: RegExp): IssueRef | null {
  const match = pattern.exec(url);
  return match?.[1] && match[2] ? issueRef(match[1], Number(match[2])) : null;
}

/**
 * Sub-issues and dependencies are github.com features. GitHub Enterprise Server is left out
 * until its REST API is confirmed to serve them; its relations stay in Tail.
 * https://docs.github.com/en/rest/issues/sub-issues says a sub-issue must belong to the same
 * repository owner as its parent. The dependency docs set no such rule.
 */
export function githubRelationSupport(baseUrl: string): RelationSupport {
  return baseUrl.replace(/\/+$/, '') === DEFAULT_BASE_URLS.github
    ? { parent: 'owner', blockedBy: 'instance' }
    : { parent: null, blockedBy: null };
}

/** The parent an issue response names: null for none, left out when the response doesn't say. */
export function parentOf(fields: IssueRelationFields): Partial<SyncedRelations> {
  if (fields.parent_issue_url === undefined) return {};
  return {
    parent: fields.parent_issue_url ? refFrom(fields.parent_issue_url, API_ISSUE_URL) : null,
  };
}

const RELATIONS_REFUSED =
  'GitHub refused to change a sub-issue or dependency. A sub-issue must be in a repository with the same owner as its parent, and the Tail GitHub App needs Issues write access to both repositories.';

type Client = { octokit: Octokit; owner: string; repo: string };

/** The issues blocking one, as references. Reads only when the summary says there are some. */
export async function blockersOf(
  { octokit, owner, repo }: Client,
  number: number,
  fields: IssueRelationFields,
): Promise<Partial<SyncedRelations>> {
  const summary = fields.issue_dependencies_summary;
  if (!summary) return {};
  if (summary.total_blocked_by === 0) return { blockedBy: [] };
  const rows = await call(() =>
    octokit.paginate('GET /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by', {
      owner,
      repo,
      issue_number: number,
      per_page: 100,
    }),
  );
  return {
    blockedBy: rows.flatMap((row) => {
      const ref = refFrom(parse(Linked, row).html_url, WEB_ISSUE_URL);
      return ref ? [ref] : [];
    }),
  };
}

/** GitHub's numeric id for an issue, which the sub-issue and dependency endpoints take. */
async function idOf(octokit: Octokit, ref: IssueRef | string): Promise<number> {
  const parsed = parseIssueRef(ref);
  if (!parsed) throw new ProviderError('invalid', `"${ref}" is not a GitHub issue reference.`);
  const { owner, repo } = repoParts(parsed.repo);
  const { data } = await call(() =>
    octokit.request('GET /repos/{owner}/{repo}/issues/{issue_number}', {
      owner,
      repo,
      issue_number: parsed.number,
    }),
  );
  return parse(Linked, data).id;
}

async function refusing<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await call(work);
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'not_found') return null;
    if (error instanceof ProviderError && error.kind === 'invalid') {
      throw new ProviderError('forbidden', RELATIONS_REFUSED, { cause: error });
    }
    throw error;
  }
}

/** The closing fields that mark an issue a duplicate of `ref`. */
export async function duplicateClose(octokit: Octokit, ref: IssueRef) {
  return { state_reason: 'duplicate' as const, duplicate_issue_id: await idOf(octokit, ref) };
}

/**
 * Moves the issue under its new parent (replacing any other) or out from its old one, and adds
 * and removes blockers. A relation that is already gone counts as removed.
 */
export async function writeRelations(
  { octokit, owner, repo }: Client,
  number: number,
  patch: RelationsPatch,
): Promise<void> {
  const self = `${owner}/${repo}#${number}`;
  if (patch.parent) {
    const { from, to } = patch.parent;
    const subIssueId = await idOf(octokit, self);
    const target = to ?? from;
    const parsed = target ? parseIssueRef(target) : null;
    if (parsed) {
      const parent = repoParts(parsed.repo);
      const where = { ...parent, issue_number: parsed.number, sub_issue_id: subIssueId };
      if (to) {
        await refusing(() =>
          octokit.request('POST /repos/{owner}/{repo}/issues/{issue_number}/sub_issues', {
            ...where,
            replace_parent: true,
          }),
        );
      } else {
        await refusing(() =>
          octokit.request('DELETE /repos/{owner}/{repo}/issues/{issue_number}/sub_issue', where),
        );
      }
    }
  }
  for (const ref of patch.blockedBy?.add ?? []) {
    await refusing(async () =>
      octokit.request('POST /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by', {
        owner,
        repo,
        issue_number: number,
        issue_id: await idOf(octokit, ref),
      }),
    );
  }
  for (const ref of patch.blockedBy?.remove ?? []) {
    await refusing(async () =>
      octokit.request(
        'DELETE /repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by/{issue_id}',
        { owner, repo, issue_number: number, issue_id: await idOf(octokit, ref) },
      ),
    );
  }
}

import { type IssueRef, issueRef, parseIssueRef, type SyncedRelations } from '@tail/domain';
import { z } from 'zod';
import type { gitlabApi } from './gitlab-api.ts';
import { ProviderError, type RelationSupport, type RelationsPatch } from './types.ts';

type Api = ReturnType<typeof gitlabApi>;

/** One entry of `GET /projects/:id/issues/:iid/links`: the linked issue and the link. */
const Link = z.object({
  iid: z.number().int(),
  web_url: z.string(),
  issue_link_id: z.number().int(),
  link_type: z.string(),
});
const Created = z.object({ link_type: z.string() });

const BLOCKING_REFUSED =
  'GitLab refused a blocking link. Blocking links need GitLab Premium or Ultimate, so blocked-by relations stay in Tail for this repository.';

/**
 * GitLab's REST API has no way to set an issue's parent: issue-to-issue children are tasks,
 * which only GraphQL work items reach. Blocking links (`is_blocked_by`) need Premium or Ultimate;
 * once GitLab refuses one, sync lists `blockedBy` as unsupported for the repository.
 */
export function gitlabRelationSupport(unsupported: readonly string[] = []): RelationSupport {
  return { parent: null, blockedBy: unsupported.includes('blockedBy') ? null : 'instance' };
}

/** `group/project#12` from an issue's web URL, relative to the GitLab instance. */
export function refFromWebUrl(baseUrl: string, webUrl: string): IssueRef | null {
  const root = new URL(baseUrl).pathname.replace(/\/+$/, '');
  const match = /^(.+)\/-\/(?:issues|work_items)\/(\d+)$/.exec(new URL(webUrl).pathname);
  if (!match?.[1] || !match[2] || !match[1].startsWith(`${root}/`)) return null;
  return issueRef(match[1].slice(root.length + 1), Number(match[2]));
}

async function links(api: Api, iid: string) {
  const { data } = await api.get(`/issues/${iid}/links`);
  if (!Array.isArray(data)) {
    throw new ProviderError('invalid', 'GitLab returned issue links that are not an array.');
  }
  return data.map((row) => {
    const result = Link.safeParse(row);
    if (!result.success) {
      throw new ProviderError('invalid', `GitLab returned an unexpected link: ${result.error}`);
    }
    return result.data;
  });
}

/** The issues blocking this one, read from its links. */
export async function readBlockers(
  api: Api,
  baseUrl: string,
  iid: string,
): Promise<Partial<SyncedRelations>> {
  const blockedBy = (await links(api, iid)).flatMap((link) => {
    const ref = link.link_type === 'is_blocked_by' ? refFromWebUrl(baseUrl, link.web_url) : null;
    return ref ? [ref] : [];
  });
  return { blockedBy };
}

/**
 * Adds and removes `is_blocked_by` links. A tier without blocking links either refuses the
 * link or stores it as `relates_to`; either way the plain link is removed again and this throws
 * `forbidden`, so sync shows why instead of writing the wrong kind of link.
 */
export async function writeBlockers(
  api: Api,
  baseUrl: string,
  iid: string,
  patch: RelationsPatch,
): Promise<void> {
  if (patch.parent) {
    throw new ProviderError('invalid', 'GitLab issues sync no parent: its REST API has none.');
  }
  for (const ref of patch.blockedBy?.add ?? []) {
    const target = parseIssueRef(ref);
    if (!target) throw new ProviderError('invalid', `"${ref}" is not a GitLab issue reference.`);
    const before = new Set((await links(api, iid)).map((link) => link.issue_link_id));
    let created: unknown;
    try {
      ({ data: created } = await api.post(
        `/issues/${iid}/links`,
        {
          target_project_id: target.repo,
          target_issue_iid: target.number,
          link_type: 'is_blocked_by',
        },
        { forbidden: BLOCKING_REFUSED },
      ));
    } catch (error) {
      if (
        error instanceof ProviderError &&
        (error.kind === 'invalid' || error.kind === 'forbidden')
      ) {
        throw new ProviderError('unsupported', BLOCKING_REFUSED, { cause: error });
      }
      throw error;
    }
    if (Created.safeParse(created).data?.link_type !== 'is_blocked_by') {
      await removeLink(api, baseUrl, iid, ref, (link) => !before.has(link.issue_link_id));
      throw new ProviderError('unsupported', BLOCKING_REFUSED);
    }
  }
  for (const ref of patch.blockedBy?.remove ?? []) {
    await removeLink(api, baseUrl, iid, ref, (link) => link.link_type === 'is_blocked_by');
  }
}

async function removeLink(
  api: Api,
  baseUrl: string,
  iid: string,
  ref: IssueRef,
  matches: (link: z.infer<typeof Link>) => boolean,
): Promise<void> {
  for (const link of await links(api, iid)) {
    if (refFromWebUrl(baseUrl, link.web_url) !== ref || !matches(link)) continue;
    try {
      await api.delete(`/issues/${iid}/links/${link.issue_link_id}`);
    } catch (error) {
      if (!(error instanceof ProviderError && error.kind === 'not_found')) throw error;
    }
  }
}

import { type ProjectApi, unlessGone } from './gitlab-labels.ts';
import { Issue, iidPath, notePath, parse } from './gitlab-records.ts';
import { type IssueGone, type IssueProvider, ProviderError } from './types.ts';

const DELETE_REFUSED =
  'GitLab refused to delete the issue (HTTP 403). Deleting an issue takes the Planner or Owner role.';
const COMMENT_DELETE_REFUSED =
  "GitLab refused to delete the comment (HTTP 403). Changing another person's comment takes the Maintainer role or higher.";

async function refusable(work: () => Promise<void>): Promise<'deleted' | 'refused'> {
  try {
    await work();
    return 'deleted';
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'forbidden') return 'refused';
    throw error;
  }
}

/**
 * Deleting issues and notes, and telling a deleted issue from a moved or confidential one. A
 * moved issue stays behind, closed, with `moved_to_id`; the REST answer names no project for it.
 */
export function gitlabDeleteMethods(api: ProjectApi) {
  return {
    async issueGone({ connection, signal, externalId }): Promise<IssueGone | null> {
      try {
        const { data } = await api(connection, signal).get(iidPath(externalId));
        const issue = parse(Issue, data);
        if (issue.moved_to_id != null) return { kind: 'transferred', repo: null, externalId: null };
        return issue.confidential ? { kind: 'hidden' } : null;
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'not_found')
          return { kind: 'deleted' };
        throw error;
      }
    },

    async deleteIssue({ connection, signal, externalId }) {
      const path = iidPath(externalId);
      return refusable(() =>
        unlessGone(() => api(connection, signal).delete(path, { forbidden: DELETE_REFUSED })),
      );
    },

    async deleteComment({ connection, signal, issueExternalId, externalId }) {
      const path = notePath(issueExternalId, externalId);
      return refusable(() =>
        unlessGone(() =>
          api(connection, signal).delete(path, { forbidden: COMMENT_DELETE_REFUSED }),
        ),
      );
    },
  } satisfies Partial<IssueProvider>;
}

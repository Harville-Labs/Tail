import { z } from 'zod';
import { call, httpStatus, parse, toProviderError } from './github-client.ts';
import type { RepositoryClient } from './github-labels.ts';
import { type IssueGone, type IssueProvider, ProviderError } from './types.ts';

const IssueRead = z.object({ html_url: z.string(), pull_request: z.unknown().optional() });
const IssueNode = z.object({
  repository: z.object({ issue: z.object({ id: z.string() }).nullable() }).nullable(),
});
const GraphqlError = z.object({ type: z.string().optional(), message: z.string().optional() });

const ISSUE_NODE = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { issue(number: $number) { id } }
}`;
const DELETE_ISSUE = `mutation($id: ID!) {
  deleteIssue(input: { issueId: $id }) { clientMutationId }
}`;

const DELETE_REFUSED = 'GitHub does not let the Tail GitHub App delete issues in this repository.';
const COMMENT_DELETE_REFUSED =
  'GitHub does not let the Tail GitHub App delete this comment in this repository.';

/** `owner/name` and the number of a GitHub issue's web URL, or null for another URL. */
function issueAt(url: string): { repo: string; number: string } | null {
  const match = /\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(url);
  return match?.[1] && match[2] ? { repo: match[1], number: match[2] } : null;
}

const isGone = (error: unknown) => error instanceof ProviderError && error.kind === 'not_found';

/**
 * Runs a GraphQL request. GitHub answers GraphQL errors with HTTP 200 and an `errors` list, which
 * Octokit throws with each error's `type`; these become the same `ProviderError` kinds as REST.
 */
async function graphql<T>(work: () => Promise<unknown>, schema: z.ZodType<T>): Promise<T> {
  try {
    return parse(schema, await work());
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const errors = z.array(GraphqlError).safeParse((error as { errors?: unknown })?.errors);
    if (!errors.success) throw toProviderError(error, DELETE_REFUSED);
    const [first] = errors.data;
    const message = first?.message ?? 'GitHub returned a GraphQL error.';
    if (first?.type === 'NOT_FOUND') throw new ProviderError('not_found', message);
    if (first?.type === 'RATE_LIMITED') throw new ProviderError('rate_limited', message);
    if (first?.type === 'FORBIDDEN' || /not accessible by integration/i.test(message)) {
      throw new ProviderError('forbidden', message);
    }
    throw new ProviderError('invalid', `GitHub rejected the request: ${message}`);
  }
}

/**
 * Deleting issues and comments, and telling a deleted issue from a moved one. A deleted issue
 * answers 410 to a reader with access; 404 also covers an issue transferred to a repository the
 * app can't see, so it reads as hidden and the Tail issue is kept. GitHub has no REST
 * endpoint that deletes an issue, so it is the GraphQL `deleteIssue` mutation, which GitHub lets
 * only repository admins run and documents no app permission for; a refusal is `refused`.
 */
export function githubDeleteMethods(client: RepositoryClient) {
  return {
    async issueGone({ connection, signal, externalId }): Promise<IssueGone | null> {
      const { octokit, owner, repo } = await client(connection, signal);
      let data: unknown;
      try {
        ({ data } = await octokit.rest.issues.get({
          owner,
          repo,
          issue_number: Number(externalId),
        }));
      } catch (error) {
        const status = httpStatus(error);
        if (status === 410) return { kind: 'deleted' };
        if (status === 404) return { kind: 'hidden' };
        throw toProviderError(error);
      }
      const issue = parse(IssueRead, data);
      if (issue.pull_request !== undefined) return { kind: 'hidden' };
      const at = issueAt(issue.html_url);
      if (at && at.repo.toLowerCase() !== connection.repo.toLowerCase()) {
        return { kind: 'transferred', repo: at.repo, externalId: at.number };
      }
      return null;
    },

    async deleteIssue({ connection, signal, externalId }) {
      const { octokit, owner, repo } = await client(connection, signal);
      try {
        const found = await graphql(
          () => octokit.graphql(ISSUE_NODE, { owner, repo, number: Number(externalId) }),
          IssueNode,
        );
        const id = found.repository?.issue?.id;
        if (!id) return 'deleted';
        await graphql(() => octokit.graphql(DELETE_ISSUE, { id }), z.unknown());
        return 'deleted';
      } catch (error) {
        if (isGone(error)) return 'deleted';
        if (error instanceof ProviderError && error.kind === 'forbidden') return 'refused';
        throw error;
      }
    },

    async deleteComment({ connection, signal, externalId }) {
      const { octokit, owner, repo } = await client(connection, signal);
      try {
        await call(
          () => octokit.rest.issues.deleteComment({ owner, repo, comment_id: Number(externalId) }),
          COMMENT_DELETE_REFUSED,
        );
        return 'deleted';
      } catch (error) {
        if (isGone(error)) return 'deleted';
        if (error instanceof ProviderError && error.kind === 'forbidden') return 'refused';
        throw error;
      }
    },
  } satisfies Partial<IssueProvider>;
}

import { Octokit } from '@octokit/rest';
import {
  type ClosingSyntax,
  normalizeLabels,
  type PullRequestState,
  type SyncedFields,
} from '@tail/domain';
import { z } from 'zod';
import { parseGitHubWebhook, verifyGitHubSignature } from './github-webhook.ts';
import {
  DEFAULT_BASE_URLS,
  type ExternalComment,
  type ExternalIssue,
  type ExternalPullRequest,
  type IssueProvider,
  type ProviderConnection,
  ProviderError,
} from './types.ts';

const Label = z.union([z.string(), z.object({ name: z.string() })]);

const Issue = z.object({
  number: z.number().int(),
  html_url: z.string(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(['open', 'closed']),
  labels: z.array(Label),
  updated_at: z.string(),
  pull_request: z.unknown().optional(),
});
type Issue = z.infer<typeof Issue>;

const PullRequest = z.object({
  number: z.number().int(),
  html_url: z.string(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(['open', 'closed']),
  draft: z.boolean().optional(),
  merged_at: z.string().nullish(),
  head: z.object({ ref: z.string() }),
  updated_at: z.string(),
});

/** https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue */
const CLOSING_SYNTAX: ClosingSyntax = {
  keywords: [
    'close',
    'closes',
    'closed',
    'fix',
    'fixes',
    'fixed',
    'resolve',
    'resolves',
    'resolved',
  ],
  case: 'any',
  lists: false,
};

function pullRequestState(pr: z.infer<typeof PullRequest>): PullRequestState {
  if (pr.merged_at) return 'merged';
  if (pr.state === 'closed') return 'closed';
  return pr.draft ? 'draft' : 'open';
}

function toPullRequest(data: unknown): ExternalPullRequest {
  const pr = parse(PullRequest, data);
  return {
    externalId: String(pr.number),
    number: pr.number,
    url: pr.html_url,
    title: pr.title,
    body: pr.body ?? '',
    sourceBranch: pr.head.ref,
    state: pullRequestState(pr),
    issueUrlPrefix: pr.html_url.replace(/\/pull\/\d+$/, '/issues/'),
    updatedAt: new Date(pr.updated_at),
  };
}

const Comment = z.object({
  id: z.number().int(),
  issue_url: z.string(),
  html_url: z.string(),
  body: z.string().nullish(),
  user: z.object({ login: z.string() }).nullish(),
  created_at: z.string(),
  updated_at: z.string(),
});

function toIssue(data: unknown): ExternalIssue {
  const issue = parse(Issue, data);
  return {
    externalId: String(issue.number),
    number: issue.number,
    url: issue.html_url,
    fields: fieldsOf(issue),
    updatedAt: new Date(issue.updated_at),
  };
}

function fieldsOf(issue: Issue): SyncedFields {
  const names = issue.labels.map((label) => (typeof label === 'string' ? label : label.name));
  return {
    title: issue.title,
    body: issue.body ?? '',
    state: issue.state,
    labels: normalizeLabels(names),
  };
}

function toComment(data: unknown): ExternalComment {
  const comment = parse(Comment, data);
  return {
    externalId: String(comment.id),
    issueExternalId: comment.issue_url.slice(comment.issue_url.lastIndexOf('/') + 1),
    author: comment.user?.login ?? 'ghost',
    body: comment.body ?? '',
    url: comment.html_url,
    createdAt: new Date(comment.created_at),
    updatedAt: new Date(comment.updated_at),
  };
}

function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new ProviderError('invalid', `GitHub returned an unexpected response: ${result.error}`);
}

function repoParts(repo: string): { owner: string; repo: string } {
  const [owner, name, ...rest] = repo.split('/');
  if (!owner || !name || rest.length > 0) {
    throw new ProviderError('invalid', `"${repo}" is not a GitHub repository. Use owner/name.`);
  }
  return { owner, repo: name };
}

function header(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const value = (headers as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : undefined;
}

function toProviderError(error: unknown, forbidden?: string): unknown {
  if (error instanceof ProviderError) return error;
  if (!(error instanceof Error) || !('status' in error) || typeof error.status !== 'number') {
    return new ProviderError('unavailable', 'GitHub could not be reached.', { cause: error });
  }
  const headers = 'response' in error ? (error.response as { headers?: unknown })?.headers : null;
  const remaining = header(headers, 'x-ratelimit-remaining');
  const reset = header(headers, 'x-ratelimit-reset');
  const retryAfter = header(headers, 'retry-after');
  const status = error.status;
  if (status === 429 || (status === 403 && (remaining === '0' || retryAfter))) {
    const at = retryAfter
      ? new Date(Date.now() + Number(retryAfter) * 1000)
      : reset
        ? new Date(Number(reset) * 1000)
        : undefined;
    return new ProviderError('rate_limited', 'GitHub rate limit reached.', {
      cause: error,
      ...(at && { retryAfter: at }),
    });
  }
  if (status === 403 && forbidden) {
    return new ProviderError('forbidden', forbidden, { cause: error });
  }
  if (status === 401 || status === 403) {
    return new ProviderError(
      'auth',
      `GitHub refused the token (HTTP ${status}). Check that it has not expired and has Issues read and write access to the repository.`,
      { cause: error },
    );
  }
  if (status === 404 || status === 410) {
    return new ProviderError('not_found', `GitHub returned HTTP ${status}.`, { cause: error });
  }
  if (status === 422) {
    return new ProviderError('invalid', `GitHub rejected the request: ${error.message}`, {
      cause: error,
    });
  }
  return new ProviderError('unavailable', `GitHub returned HTTP ${status}.`, { cause: error });
}

async function call<T>(work: () => Promise<T>, forbidden?: string): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toProviderError(error, forbidden);
  }
}

const PULL_REQUESTS_FORBIDDEN =
  'GitHub refused to show pull requests (HTTP 403). Give the token Pull requests read access to link them.';

/** GitHub Enterprise Server only serves the older REST version. */
const GITHUB_API_VERSION = '2026-03-10';
const GHES_API_VERSION = '2022-11-28';

export type GitHubProviderOptions = { fetch: typeof fetch };

/** GitHub and GitHub Enterprise Server through the REST API, authenticated with a token. */
export function createGitHubProvider(options: GitHubProviderOptions): IssueProvider {
  function client(connection: ProviderConnection, signal?: AbortSignal) {
    const baseUrl = connection.baseUrl.replace(/\/+$/, '');
    const octokit = new Octokit({
      auth: connection.token,
      baseUrl,
      userAgent: 'Tail',
      log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      request: { fetch: options.fetch, ...(signal && { signal }) },
    });
    const version = baseUrl === DEFAULT_BASE_URLS.github ? GITHUB_API_VERSION : GHES_API_VERSION;
    octokit.hook.before('request', (request) => {
      request.headers['x-github-api-version'] = version;
    });
    return { octokit, ...repoParts(connection.repo) };
  }

  return {
    kind: 'github',
    closingSyntax: CLOSING_SYNTAX,
    verifyWebhook: ({ request, secret }) => verifyGitHubSignature(request, secret),
    parseWebhook: ({ request }) => parseGitHubWebhook(request),

    async getIssue({ connection, signal, externalId }) {
      const { octokit, owner, repo } = client(connection, signal);
      try {
        const { data } = await call(() =>
          octokit.rest.issues.get({ owner, repo, issue_number: Number(externalId) }),
        );
        return parse(Issue, data).pull_request === undefined ? toIssue(data) : null;
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'not_found') return null;
        throw error;
      }
    },

    async *listIssuesUpdatedSince({ connection, signal, since }) {
      const { octokit, owner, repo } = client(connection, signal);
      const pages = octokit.paginate.iterator(octokit.rest.issues.listForRepo, {
        owner,
        repo,
        state: 'all',
        sort: 'updated',
        direction: 'asc',
        per_page: 100,
        ...(since && { since: since.toISOString() }),
      });
      const iterator = pages[Symbol.asyncIterator]();
      while (true) {
        const page = await call(() => iterator.next());
        if (page.done) return;
        for (const data of page.value.data) {
          if (parse(Issue, data).pull_request === undefined) yield toIssue(data);
        }
      }
    },

    async createIssue({ connection, signal, fields }) {
      const { octokit, owner, repo } = client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.create({
          owner,
          repo,
          title: fields.title,
          body: fields.body,
          labels: fields.labels,
        }),
      );
      const created = toIssue(data);
      if (fields.state === 'open') return created;
      const { data: closed } = await call(() =>
        octokit.rest.issues.update({ owner, repo, issue_number: created.number, state: 'closed' }),
      );
      return toIssue(closed);
    },

    async updateIssue({ connection, signal, externalId, patch }) {
      const { octokit, owner, repo } = client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.update({
          owner,
          repo,
          issue_number: Number(externalId),
          ...(patch.title !== undefined && { title: patch.title }),
          ...(patch.body !== undefined && { body: patch.body }),
          ...(patch.state !== undefined && { state: patch.state }),
          ...(patch.labels !== undefined && { labels: patch.labels }),
        }),
      );
      return toIssue(data);
    },

    async getPullRequest({ connection, signal, externalId }) {
      const { octokit, owner, repo } = client(connection, signal);
      try {
        const { data } = await call(
          () => octokit.rest.pulls.get({ owner, repo, pull_number: Number(externalId) }),
          PULL_REQUESTS_FORBIDDEN,
        );
        return toPullRequest(data);
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'not_found') return null;
        throw error;
      }
    },

    async *listPullRequestsUpdatedSince({ connection, signal, since }) {
      const { octokit, owner, repo } = client(connection, signal);
      const pages = octokit.paginate.iterator(octokit.rest.pulls.list, {
        owner,
        repo,
        state: 'all',
        sort: 'updated',
        direction: 'desc',
        per_page: 100,
      });
      const iterator = pages[Symbol.asyncIterator]();
      while (true) {
        const page = await call(() => iterator.next(), PULL_REQUESTS_FORBIDDEN);
        if (page.done) return;
        for (const data of page.value.data) {
          const pr = toPullRequest(data);
          if (pr.updatedAt < since) return;
          yield pr;
        }
      }
    },

    async listComments({ connection, signal, issueExternalId }) {
      const { octokit, owner, repo } = client(connection, signal);
      const rows = await call(() =>
        octokit.paginate(octokit.rest.issues.listComments, {
          owner,
          repo,
          issue_number: Number(issueExternalId),
          per_page: 100,
        }),
      );
      return rows.map(toComment);
    },

    async createComment({ connection, signal, issueExternalId, body }) {
      const { octokit, owner, repo } = client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.createComment({
          owner,
          repo,
          issue_number: Number(issueExternalId),
          body,
        }),
      );
      return toComment(data);
    },

    async updateComment({ connection, signal, externalId, body }) {
      const { octokit, owner, repo } = client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.updateComment({ owner, repo, comment_id: Number(externalId), body }),
      );
      return toComment(data);
    },
  };
}

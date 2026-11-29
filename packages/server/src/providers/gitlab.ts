import {
  type ClosingSyntax,
  normalizeLabels,
  type PullRequestState,
  type SyncedFields,
} from '@tail/domain';
import { z } from 'zod';
import { gitlabApi } from './gitlab-api.ts';
import { parseGitLabWebhook, verifyGitLabToken } from './gitlab-webhook.ts';
import {
  type ExternalComment,
  type ExternalIssue,
  type ExternalPullRequest,
  type IssueProvider,
  type ProviderConnection,
  ProviderError,
} from './types.ts';

const Issue = z.object({
  iid: z.number().int(),
  web_url: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  state: z.enum(['opened', 'closed']),
  labels: z.array(z.string()),
  confidential: z.boolean().optional(),
  updated_at: z.string(),
});
type Issue = z.infer<typeof Issue>;

const MergeRequest = z.object({
  iid: z.number().int(),
  web_url: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  state: z.enum(['opened', 'closed', 'locked', 'merged']),
  draft: z.boolean().optional(),
  work_in_progress: z.boolean().optional(),
  source_branch: z.string(),
  updated_at: z.string(),
});
type MergeRequest = z.infer<typeof MergeRequest>;

/** https://docs.gitlab.com/user/project/issues/managing_issues/#default-closing-pattern */
const CLOSING_SYNTAX: ClosingSyntax = {
  keywords: [
    ...['close', 'closes', 'closed', 'closing', 'fix', 'fixes', 'fixed', 'fixing'],
    ...['resolve', 'resolves', 'resolved', 'resolving'],
    ...['implement', 'implements', 'implemented', 'implementing'],
  ],
  case: 'first-letter',
  lists: true,
};

const MERGE_REQUESTS_FORBIDDEN =
  'GitLab refused to show merge requests (HTTP 403). Check that merge requests are enabled on the project and the token can read them.';

function mergeRequestState(mr: MergeRequest): PullRequestState {
  if (mr.state === 'merged') return 'merged';
  if (mr.state === 'closed') return 'closed';
  return mr.draft || mr.work_in_progress ? 'draft' : 'open';
}

function toPullRequest(data: unknown): ExternalPullRequest {
  const mr = parse(MergeRequest, data);
  return {
    externalId: String(mr.iid),
    number: mr.iid,
    url: mr.web_url,
    title: mr.title,
    body: mr.description ?? '',
    sourceBranch: mr.source_branch,
    state: mergeRequestState(mr),
    issueUrlPrefix: mr.web_url.replace(/\/-\/merge_requests\/\d+$/, '/-/issues/'),
    updatedAt: new Date(mr.updated_at),
  };
}

const Note = z.object({
  id: z.number().int(),
  body: z.string().nullish(),
  author: z.object({ username: z.string() }).nullish(),
  system: z.boolean().optional(),
  internal: z.boolean().optional(),
  confidential: z.boolean().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
});
type Note = z.infer<typeof Note>;

function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new ProviderError('invalid', `GitLab returned an unexpected response: ${result.error}`);
}

function toIssue(issue: Issue): ExternalIssue {
  return {
    externalId: String(issue.iid),
    number: issue.iid,
    url: issue.web_url,
    fields: {
      title: issue.title,
      body: issue.description ?? '',
      state: issue.state === 'opened' ? 'open' : 'closed',
      labels: normalizeLabels(issue.labels),
    },
    updatedAt: new Date(issue.updated_at),
  };
}

const isSynced = (note: Note) => !note.system && !note.internal && !note.confidential;

function toComment(
  connection: ProviderConnection,
  issueExternalId: string,
  note: Note,
): ExternalComment {
  const base = connection.baseUrl.replace(/\/+$/, '');
  return {
    externalId: String(note.id),
    issueExternalId,
    author: note.author?.username ?? 'ghost',
    body: note.body ?? '',
    url: `${base}/${connection.repo}/-/issues/${issueExternalId}#note_${note.id}`,
    createdAt: new Date(note.created_at),
    updatedAt: new Date(note.updated_at),
  };
}

function issueBody(patch: Partial<SyncedFields>): Record<string, unknown> {
  return {
    ...(patch.title !== undefined && { title: patch.title }),
    ...(patch.body !== undefined && { description: patch.body }),
    ...(patch.state !== undefined && { state_event: patch.state === 'open' ? 'reopen' : 'close' }),
    ...(patch.labels !== undefined && { labels: patch.labels.join(',') }),
  };
}

const iidPath = (externalId: string) => {
  if (!/^\d+$/.test(externalId)) {
    throw new ProviderError('invalid', `"${externalId}" is not a GitLab issue number.`);
  }
  return `/issues/${externalId}`;
};

export type GitLabProviderOptions = { fetch: typeof fetch };

/**
 * GitLab.com and self-managed GitLab through the v4 REST API, authenticated with a project,
 * group, or personal access token. Confidential issues and internal and system notes are skipped,
 * so nothing private on GitLab reaches Tail.
 */
export function createGitLabProvider(options: GitLabProviderOptions): IssueProvider {
  const api = (connection: ProviderConnection, signal?: AbortSignal) =>
    gitlabApi(options.fetch, connection, signal);

  return {
    kind: 'gitlab',
    closingSyntax: CLOSING_SYNTAX,
    verifyWebhook: ({ request, secret }) => verifyGitLabToken(request, secret),
    parseWebhook: ({ request }) => parseGitLabWebhook(request),

    async getIssue({ connection, signal, externalId }) {
      try {
        const { data } = await api(connection, signal).get(iidPath(externalId));
        const issue = parse(Issue, data);
        return issue.confidential ? null : toIssue(issue);
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'not_found') return null;
        throw error;
      }
    },

    async *listIssuesUpdatedSince({ connection, signal, since }) {
      const pages = api(connection, signal).pages('/issues', {
        scope: 'all',
        order_by: 'updated_at',
        sort: 'asc',
        ...(since && { updated_after: since.toISOString() }),
      });
      for await (const page of pages) {
        for (const data of page) {
          const issue = parse(Issue, data);
          if (!issue.confidential) yield toIssue(issue);
        }
      }
    },

    async createIssue({ connection, signal, fields }) {
      const client = api(connection, signal);
      const { state, ...open } = fields;
      const { data } = await client.post('/issues', issueBody(open));
      const created = toIssue(parse(Issue, data));
      if (state === 'open') return created;
      const { data: closed } = await client.put(iidPath(created.externalId), {
        state_event: 'close',
      });
      return toIssue(parse(Issue, closed));
    },

    async updateIssue({ connection, signal, externalId, patch }) {
      const { data } = await api(connection, signal).put(iidPath(externalId), issueBody(patch));
      return toIssue(parse(Issue, data));
    },

    async getPullRequest({ connection, signal, externalId }) {
      if (!/^\d+$/.test(externalId)) {
        throw new ProviderError('invalid', `"${externalId}" is not a GitLab merge request number.`);
      }
      try {
        const { data } = await api(connection, signal).get(`/merge_requests/${externalId}`, {
          forbidden: MERGE_REQUESTS_FORBIDDEN,
        });
        return toPullRequest(data);
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'not_found') return null;
        throw error;
      }
    },

    async *listPullRequestsUpdatedSince({ connection, signal, since }) {
      const pages = api(connection, signal).pages(
        '/merge_requests',
        {
          scope: 'all',
          state: 'all',
          order_by: 'updated_at',
          sort: 'desc',
          updated_after: since.toISOString(),
        },
        MERGE_REQUESTS_FORBIDDEN,
      );
      for await (const page of pages) {
        for (const data of page) yield toPullRequest(data);
      }
    },

    async listComments({ connection, signal, issueExternalId }) {
      const comments: ExternalComment[] = [];
      const pages = api(connection, signal).pages(`${iidPath(issueExternalId)}/notes`, {
        order_by: 'created_at',
        sort: 'asc',
      });
      for await (const page of pages) {
        for (const data of page) {
          const note = parse(Note, data);
          if (isSynced(note)) comments.push(toComment(connection, issueExternalId, note));
        }
      }
      return comments;
    },

    async createComment({ connection, signal, issueExternalId, body }) {
      const { data } = await api(connection, signal).post(`${iidPath(issueExternalId)}/notes`, {
        body,
      });
      return toComment(connection, issueExternalId, parse(Note, data));
    },

    async updateComment({ connection, signal, issueExternalId, externalId, body }) {
      if (!/^\d+$/.test(externalId)) {
        throw new ProviderError('invalid', `"${externalId}" is not a GitLab note id.`);
      }
      const { data } = await api(connection, signal).put(
        `${iidPath(issueExternalId)}/notes/${externalId}`,
        { body },
      );
      return toComment(connection, issueExternalId, parse(Note, data));
    },
  };
}

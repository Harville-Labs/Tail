import {
  type ClosingSyntax,
  type PullRequestState,
  readMarker,
  withMarker,
  writeDescription,
} from '@tail/domain';
import { z } from 'zod';
import { gitlabApi } from './gitlab-api.ts';
import { gitlabLabelMethods } from './gitlab-labels.ts';
import { gitlabRelationSupport, readBlockers, writeBlockers } from './gitlab-links.ts';
import {
  Issue,
  iidPath,
  issueBody,
  milestoneBody,
  milestonePath,
  parse,
  toIssue,
  toMilestone,
  writeIssue,
} from './gitlab-records.ts';
import { listGitLabTemplateFiles } from './gitlab-templates.ts';
import { parseGitLabWebhook, verifyGitLabToken } from './gitlab-webhook.ts';
import {
  type ExternalComment,
  type ExternalMilestone,
  type ExternalPullRequest,
  type IssuePage,
  type IssueProvider,
  type ProviderConnection,
  ProviderError,
} from './types.ts';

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

const Hook = z.object({
  url: z.string(),
  alert_status: z.string().nullish(),
  disabled_until: z.string().nullish(),
});

const PAGE_SIZE = 100;
const RECENT_ISSUES = 50;
const UNREADABLE = new Set<string>(['auth', 'forbidden', 'not_found']);

const isSynced = (note: Note) => !note.system && !note.internal && !note.confidential;

function toComment(
  connection: ProviderConnection,
  issueExternalId: string,
  note: Note,
): ExternalComment {
  const base = connection.baseUrl.replace(/\/+$/, '');
  const { body, tailId } = readMarker(note.body ?? '');
  return {
    externalId: String(note.id),
    issueExternalId,
    author: note.author?.username ?? 'ghost',
    body,
    tailId,
    url: `${base}/${connection.repo}/-/issues/${issueExternalId}#note_${note.id}`,
    createdAt: new Date(note.created_at),
    updatedAt: new Date(note.updated_at),
  };
}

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
        const client = api(connection, signal);
        const { data } = await client.get(iidPath(externalId));
        const issue = parse(Issue, data);
        if (issue.confidential) return null;
        if (!gitlabRelationSupport(connection.unsupported).blockedBy) return toIssue(issue);
        const relations = await readBlockers(client, connection.baseUrl, externalId);
        return { ...toIssue(issue), relations };
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'not_found') return null;
        throw error;
      }
    },

    async listIssuePage({ connection, signal, since, page, openOnly }): Promise<IssuePage> {
      const { data } = await api(connection, signal).get('/issues', {
        query: {
          scope: 'all',
          order_by: 'updated_at',
          sort: 'asc',
          ...(since && { updated_after: since.toISOString() }),
          ...(openOnly && { state: 'opened' }),
          per_page: String(PAGE_SIZE),
          page: String(page),
        },
      });
      if (!Array.isArray(data)) {
        throw new ProviderError('invalid', 'GitLab returned a listing that is not an array.');
      }
      const rows = data.map((row) => parse(Issue, row));
      const last = rows.at(-1);
      return {
        issues: rows.filter((issue) => !issue.confidential).map(toIssue),
        lastUpdatedAt: last ? new Date(last.updated_at) : null,
        full: rows.length === PAGE_SIZE,
      };
    },

    async listRecentIssues({ connection, signal }) {
      const { data } = await api(connection, signal).get('/issues', {
        query: {
          scope: 'all',
          order_by: 'created_at',
          sort: 'desc',
          per_page: String(RECENT_ISSUES),
        },
      });
      if (!Array.isArray(data)) {
        throw new ProviderError('invalid', 'GitLab returned a listing that is not an array.');
      }
      return data
        .map((row) => parse(Issue, row))
        .filter((issue) => !issue.confidential)
        .map(toIssue);
    },

    async checkRepository({ connection, signal }) {
      try {
        await api(connection, signal).get('');
      } catch (error) {
        if (!(error instanceof ProviderError && error.kind === 'not_found')) throw error;
        throw new ProviderError(
          'repository_not_found',
          `GitLab has no project ${connection.repo} that this token can see. It was deleted, moved, or the token lost access. Fix that or save a new token, then resume sync.`,
          { cause: error },
        );
      }
    },

    async getWebhookStatus({ connection, signal, url }) {
      let hooks: unknown;
      try {
        ({ data: hooks } = await api(connection, signal).get('/hooks'));
      } catch (error) {
        if (error instanceof ProviderError && UNREADABLE.has(error.kind))
          return { state: 'unknown' };
        throw error;
      }
      if (!Array.isArray(hooks)) return { state: 'unknown' };
      const hook = hooks.map((row) => parse(Hook, row)).find((h) => h.url === url);
      if (!hook) return { state: 'problem', detail: `No webhook on GitLab points at ${url}.` };
      const until = hook.disabled_until ? new Date(hook.disabled_until) : null;
      if (hook.alert_status === 'disabled') {
        return {
          state: 'problem',
          detail: 'GitLab disabled the webhook after repeated failed deliveries.',
        };
      }
      if (hook.alert_status === 'temporarily_disabled' || (until && until > new Date())) {
        return {
          state: 'problem',
          detail: `GitLab paused the webhook after failed deliveries${until ? ` until ${until.toISOString()}` : ''}.`,
        };
      }
      return { state: 'ok' };
    },

    webhookUrl: ({ origin, integrationId }) => `${origin}/webhooks/gitlab/${integrationId}`,

    async ensureWebhook({ connection, signal, url, secret }) {
      const client = api(connection, signal);
      const { data: hooks } = await client.get('/hooks');
      if (Array.isArray(hooks) && hooks.some((row) => parse(Hook, row).url === url)) {
        return 'exists';
      }
      await client.post('/hooks', {
        url,
        token: secret,
        issues_events: true,
        note_events: true,
        merge_requests_events: true,
        milestone_events: true,
        push_events: false,
        enable_ssl_verification: url.startsWith('https://'),
      });
      return 'created';
    },

    issueUrlPrefix: ({ baseUrl, repo }) => `${baseUrl.replace(/\/+$/, '')}/${repo}/-/issues/`,

    async createIssue({ connection, signal, fields, tailId, copies, milestoneId }) {
      const client = api(connection, signal);
      const { state, closeReason: _reason, milestone, dueDate, estimate, ...open } = fields;
      const created = await writeIssue(
        (body) => client.post('/issues', body),
        issueBody(
          {
            ...open,
            body: writeDescription(open.body, { copies, tailId }),
            ...(milestone !== null && { milestone }),
            ...(dueDate !== null && { dueDate }),
            ...(estimate !== null && { estimate }),
          },
          milestoneId,
        ),
      );
      if (state === 'open') return created;
      const { data: closed } = await client.put(iidPath(created.externalId), {
        state_event: 'close',
      });
      return toIssue(parse(Issue, closed));
    },

    async updateIssue({ connection, signal, externalId, patch, copies, milestoneId }) {
      const client = api(connection, signal);
      const { closeReason: _reason, ...carried } = patch;
      const fields =
        carried.body === undefined
          ? carried
          : { ...carried, body: writeDescription(carried.body, { copies }) };
      return writeIssue(
        (body) => client.put(iidPath(externalId), body),
        issueBody(fields, milestoneId),
      );
    },

    async listMilestones({ connection, signal }) {
      const milestones: ExternalMilestone[] = [];
      for await (const page of api(connection, signal).pages('/milestones', {})) {
        for (const data of page) milestones.push(toMilestone(data));
      }
      return milestones;
    },

    async createMilestone({ connection, signal, fields }) {
      const client = api(connection, signal);
      const { state, ...open } = fields;
      const { data } = await client.post('/milestones', milestoneBody(open));
      const created = toMilestone(data);
      if (state === 'open') return created;
      const { data: closed } = await client.put(milestonePath(created.externalId), {
        state_event: 'close',
      });
      return toMilestone(closed);
    },

    async updateMilestone({ connection, signal, externalId, patch }) {
      const { data } = await api(connection, signal).put(
        milestonePath(externalId),
        milestoneBody(patch),
      );
      return toMilestone(data);
    },

    ...gitlabLabelMethods(api),

    relationSupport: (connection) => gitlabRelationSupport(connection.unsupported),

    async updateRelations({ connection, signal, externalId, patch }) {
      iidPath(externalId);
      await writeBlockers(api(connection, signal), connection.baseUrl, externalId, patch);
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

    async createComment({ connection, signal, issueExternalId, body, tailId }) {
      const { data } = await api(connection, signal).post(`${iidPath(issueExternalId)}/notes`, {
        body: withMarker(body, tailId),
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

    listIssueTemplateFiles: ({ connection, signal }) =>
      listGitLabTemplateFiles(api(connection, signal)),
  };
}

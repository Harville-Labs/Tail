import {
  type ClosingSyntax,
  type PullRequestState,
  readMarker,
  withMarker,
  writeDescription,
} from '@tail/domain';
import { z } from 'zod';
import type { GitHubAppClient } from './github-app.ts';
import { botLogin, GITHUB_APP_ROUTES } from './github-app-manifest.ts';
import { call, octokit, parse, repoParts } from './github-client.ts';
import { githubDeleteMethods } from './github-deletes.ts';
import { githubLabelMethods } from './github-labels.ts';
import { Issue, milestoneBody, toIssue, toMilestone } from './github-records.ts';
import {
  blockersOf,
  duplicateClose,
  githubRelationSupport,
  type IssueRelationFields,
  writeRelations,
} from './github-relations.ts';
import { listGitHubTemplateFiles } from './github-templates.ts';
import { parseGitHubWebhook, verifyGitHubSignature } from './github-webhook.ts';
import {
  DEFAULT_BASE_URLS,
  type ExternalComment,
  type ExternalIssue,
  type ExternalPullRequest,
  type IssuePage,
  type IssueProvider,
  type ProviderConnection,
  ProviderError,
} from './types.ts';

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

/** Adds the issue's blockers, which GitHub lists apart from the issue, when it has any. */
async function withBlockers(
  client: Parameters<typeof blockersOf>[0],
  issue: ExternalIssue,
  fields: IssueRelationFields,
): Promise<ExternalIssue> {
  const blockers = await blockersOf(client, issue.number, fields);
  return { ...issue, relations: { ...issue.relations, ...blockers } };
}

const PAGE_SIZE = 100;
const RECENT_ISSUES = 50;

function toComment(data: unknown): ExternalComment {
  const comment = parse(Comment, data);
  const { body, tailId } = readMarker(comment.body ?? '');
  return {
    externalId: String(comment.id),
    issueExternalId: comment.issue_url.slice(comment.issue_url.lastIndexOf('/') + 1),
    author: comment.user?.login ?? 'ghost',
    body,
    url: comment.html_url,
    createdAt: new Date(comment.created_at),
    updatedAt: new Date(comment.updated_at),
    tailId,
  };
}

const PULL_REQUESTS_FORBIDDEN =
  "GitHub refused to show pull requests (HTTP 403). Accept the Tail GitHub App's Pull requests read permission on GitHub to link them.";

export type GitHubProviderOptions = { fetch: typeof fetch; app: GitHubAppClient };

/**
 * GitHub and GitHub Enterprise Server through the REST API, authenticated as an installation of
 * the instance's GitHub App with short-lived installation tokens.
 */
export function createGitHubProvider(options: GitHubProviderOptions): IssueProvider {
  async function client(connection: ProviderConnection, signal?: AbortSignal) {
    if (connection.auth.kind !== 'installation') {
      throw new ProviderError(
        'auth',
        'GitHub repositories connect through the Tail GitHub App. Remove this integration and connect the repository again.',
      );
    }
    const { installationId } = connection.auth;
    if (installationId === null) {
      throw new ProviderError(
        'auth',
        `The Tail GitHub App is no longer installed for ${connection.repo}. Add it to GitHub again from Settings → Integrations and connect the repository, which resumes sync.`,
      );
    }
    const app = await options.app.credentials();
    const token = await options.app.installationToken(installationId);
    return {
      octokit: octokit({
        baseUrl: connection.baseUrl,
        fetch: options.fetch,
        token,
        ...(signal && { signal }),
      }),
      bot: botLogin(app.slug),
      ...repoParts(connection.repo),
    };
  }

  return {
    kind: 'github',
    closingSyntax: CLOSING_SYNTAX,
    verifyWebhook: ({ request, secret }) => verifyGitHubSignature(request, secret),
    parseWebhook: ({ request }) => parseGitHubWebhook(request),

    async getIssue({ connection, signal, externalId }) {
      const { octokit, owner, repo, bot } = await client(connection, signal);
      try {
        const { data } = await call(() =>
          octokit.rest.issues.get({ owner, repo, issue_number: Number(externalId) }),
        );
        const issue = parse(Issue, data);
        const moved = !issue.html_url
          .toLowerCase()
          .includes(`/${owner}/${repo}/issues/`.toLowerCase());
        if (issue.pull_request !== undefined || moved) return null;
        return withBlockers({ octokit, owner, repo }, toIssue(data, bot), issue);
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'not_found') return null;
        throw error;
      }
    },

    async listIssuePage({ connection, signal, since, page, openOnly }): Promise<IssuePage> {
      const { octokit, owner, repo, bot } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.listForRepo({
          owner,
          repo,
          state: openOnly ? 'open' : 'all',
          sort: 'updated',
          direction: 'asc',
          per_page: PAGE_SIZE,
          ...(since && { since: since.toISOString() }),
          ...(page > 1 && { page }),
        }),
      );
      const rows = data.map((row) => parse(Issue, row));
      const last = rows.at(-1);
      const issues: ExternalIssue[] = [];
      for (const [i, row] of rows.entries()) {
        if (row.pull_request !== undefined) continue;
        issues.push(await withBlockers({ octokit, owner, repo }, toIssue(data[i], bot), row));
      }
      return {
        issues,
        lastUpdatedAt: last ? new Date(last.updated_at) : null,
        full: rows.length === PAGE_SIZE,
      };
    },

    async listRecentIssues({ connection, signal }) {
      const { octokit, owner, repo, bot } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.listForRepo({
          owner,
          repo,
          state: 'all',
          sort: 'created',
          direction: 'desc',
          per_page: RECENT_ISSUES,
        }),
      );
      return data
        .filter((row) => parse(Issue, row).pull_request === undefined)
        .map((row) => toIssue(row, bot));
    },

    async checkRepository({ connection, signal }) {
      const { octokit, owner, repo } = await client(connection, signal);
      let hasIssues: boolean;
      try {
        const { data } = await call(() => octokit.rest.repos.get({ owner, repo }));
        hasIssues = data.has_issues !== false;
      } catch (error) {
        if (!(error instanceof ProviderError && error.kind === 'not_found')) throw error;
        throw new ProviderError(
          'repository_not_found',
          `GitHub has no repository ${connection.repo} that the Tail GitHub App can see. It was deleted, renamed, or removed from the app's installation. Grant the app access with Manage on GitHub, then resume sync.`,
          { cause: error },
        );
      }
      if (!hasIssues) {
        throw new ProviderError(
          'repository_not_found',
          `Issues are turned off for ${connection.repo} on GitHub, so Tail stopped syncing it rather than read its issues as deleted. Turn Issues back on in the repository's settings, then resume sync.`,
        );
      }
    },

    ...githubDeleteMethods(client),

    async getWebhookStatus({ url }) {
      let hook: Awaited<ReturnType<GitHubAppClient['webhook']>>;
      try {
        hook = await options.app.webhook();
      } catch (error) {
        if (error instanceof ProviderError && error.kind !== 'rate_limited') {
          return { state: 'unknown' };
        }
        throw error;
      }
      if (hook.url !== url) {
        return {
          state: 'problem',
          detail: `The Tail GitHub App sends webhooks to ${hook.url ?? 'nowhere'}, not ${url}. Change the webhook URL in the app's settings on GitHub.`,
        };
      }
      const code = hook.lastStatus;
      if (code && (code < 200 || code >= 300)) {
        return {
          state: 'problem',
          detail: `GitHub's last delivery to Tail failed with HTTP ${code}. The app's Advanced settings on GitHub list each delivery.`,
        };
      }
      return { state: 'ok' };
    },

    webhookUrl: ({ origin }) => `${origin}${GITHUB_APP_ROUTES.webhook}`,
    ensureWebhook: async () => 'managed',

    issueUrlPrefix: ({ baseUrl, repo }) => {
      const api = baseUrl.replace(/\/+$/, '');
      const web =
        api === DEFAULT_BASE_URLS.github ? 'https://github.com' : api.replace(/\/api\/v3$/, '');
      return `${web}/${repo}/issues/`;
    },

    async createIssue({ connection, signal, fields, tailId, copies, milestoneId }) {
      const { octokit, owner, repo, bot } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.create({
          owner,
          repo,
          title: fields.title,
          body: writeDescription(fields.body, { copies, tailId }),
          labels: fields.labels,
          ...(milestoneId !== null && { milestone: Number(milestoneId) }),
        }),
      );
      const created = toIssue(data, bot);
      if (fields.state === 'open') return created;
      const { data: closed } = await call(() =>
        octokit.rest.issues.update({
          owner,
          repo,
          issue_number: created.number,
          state: 'closed',
          state_reason: fields.closeReason ?? 'completed',
        }),
      );
      return toIssue(closed, bot);
    },

    async updateIssue({ connection, signal, externalId, patch, copies, milestoneId, duplicateOf }) {
      const { octokit, owner, repo, bot } = await client(connection, signal);
      const issue_number = Number(externalId);
      const reason = patch.closeReason ?? null;
      if (patch.state === undefined && reason !== null) {
        // GitHub ignores state_reason unless the state changes, so a new reason on a closed
        // issue needs a reopen first.
        await call(() => octokit.rest.issues.update({ owner, repo, issue_number, state: 'open' }));
      }
      const closes = patch.state === 'closed' || (patch.state === undefined && reason !== null);
      const duplicate =
        patch.state === 'closed' && duplicateOf && githubRelationSupport(connection.baseUrl).parent
          ? await duplicateClose(octokit, duplicateOf)
          : {};
      const { data } = await call(() =>
        octokit.rest.issues.update({
          owner,
          repo,
          issue_number,
          ...(patch.title !== undefined && { title: patch.title }),
          ...(patch.body !== undefined && { body: writeDescription(patch.body, { copies }) }),
          ...(patch.state === 'open' && { state: 'open' as const }),
          ...(closes && { state: 'closed' as const, state_reason: reason ?? 'completed' }),
          ...(closes && duplicate),
          ...(patch.labels !== undefined && { labels: patch.labels }),
          ...(patch.milestone !== undefined && {
            milestone: milestoneId ? Number(milestoneId) : null,
          }),
        }),
      );
      return toIssue(data, bot);
    },

    async listMilestones({ connection, signal }) {
      const { octokit, owner, repo } = await client(connection, signal);
      const rows = await call(() =>
        octokit.paginate(octokit.rest.issues.listMilestones, {
          owner,
          repo,
          state: 'all',
          per_page: 100,
        }),
      );
      return rows.map(toMilestone);
    },

    async createMilestone({ connection, signal, fields }) {
      const { octokit, owner, repo } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.createMilestone({
          owner,
          repo,
          title: fields.title,
          description: fields.description,
          state: fields.state,
          ...milestoneBody({ dueDate: fields.dueDate }),
        }),
      );
      return toMilestone(data);
    },

    async updateMilestone({ connection, signal, externalId, patch }) {
      const { octokit, owner, repo } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.request('PATCH /repos/{owner}/{repo}/milestones/{milestone_number}', {
          owner,
          repo,
          milestone_number: Number(externalId),
          ...milestoneBody(patch),
        }),
      );
      return toMilestone(data);
    },

    ...githubLabelMethods(client),

    relationSupport: (connection) => githubRelationSupport(connection.baseUrl),

    async updateRelations({ connection, signal, externalId, patch }) {
      const { octokit, owner, repo } = await client(connection, signal);
      await writeRelations({ octokit, owner, repo }, Number(externalId), patch);
    },

    async getPullRequest({ connection, signal, externalId }) {
      const { octokit, owner, repo } = await client(connection, signal);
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
      const { octokit, owner, repo } = await client(connection, signal);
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
      const { octokit, owner, repo } = await client(connection, signal);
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

    async createComment({ connection, signal, issueExternalId, body, tailId }) {
      const { octokit, owner, repo } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.createComment({
          owner,
          repo,
          issue_number: Number(issueExternalId),
          body: withMarker(body, tailId),
        }),
      );
      return toComment(data);
    },

    async updateComment({ connection, signal, externalId, body }) {
      const { octokit, owner, repo } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.updateComment({ owner, repo, comment_id: Number(externalId), body }),
      );
      return toComment(data);
    },

    async listIssueTemplateFiles({ connection, signal }) {
      const { octokit, owner, repo } = await client(connection, signal);
      return listGitHubTemplateFiles(octokit, owner, repo);
    },
  };
}

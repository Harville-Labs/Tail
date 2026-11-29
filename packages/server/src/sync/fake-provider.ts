import { type ExternalAuthor, normalizeLabels, type SyncedFields } from '@tail/domain';
import {
  type ExternalComment,
  type ExternalIssue,
  type ExternalPullRequest,
  type IssueProvider,
  ProviderError,
  type WebhookStatus,
} from '../providers/types.ts';

type PullRequestInput = Partial<Omit<ExternalPullRequest, 'externalId' | 'number' | 'url'>>;

/** Who opens issues on the fake provider, and the token's own account that Tail pushes as. */
export const FAKE_AUTHOR: ExternalAuthor = {
  name: 'octocat',
  url: 'https://github.example/octocat',
};
const FAKE_BOT: ExternalAuthor = { name: 'tail-bot', url: 'https://github.example/tail-bot' };

type Write = 'createIssue' | 'updateIssue' | 'createComment' | 'updateComment';

/**
 * An in-memory provider for sync tests. The webhook secret is sent as the signature. Listings
 * page `pageSize` issues at a time, so checkpointed polls are exercised with few issues.
 */
export function fakeProvider(options: { pageSize?: number; repo?: string } = {}) {
  const pageSize = options.pageSize ?? 100;
  const web = `https://github.example/${options.repo ?? 'acme/app'}`;
  const issues = new Map<string, ExternalIssue>();
  const comments = new Map<string, ExternalComment[]>();
  const pullRequests = new Map<string, ExternalPullRequest>();
  const writes: { kind: Write; externalId: string }[] = [];
  let pullRequestsForbidden: ProviderError | null = null;
  let repositoryGone = false;
  let webhookStatus: WebhookStatus = { state: 'unknown' };
  let nextNumber = 1;
  let nextComment = 1000;
  let failWith: ProviderError | null = null;
  let clock = 0;

  /** Strictly increasing times, so two edits never share an update time. */
  function tick(at?: Date): Date {
    clock = Math.max(clock + 1, at?.getTime() ?? Date.now());
    return new Date(clock);
  }

  function store(
    number: number,
    fields: SyncedFields,
    updatedAt: Date,
    tailId: string | null = null,
    author: ExternalAuthor | null = issues.get(String(number))?.author ?? null,
    copies: readonly string[] = issues.get(String(number))?.copies ?? [],
  ): ExternalIssue {
    const issue: ExternalIssue = {
      externalId: String(number),
      number,
      url: `${web}/issues/${number}`,
      fields: { ...fields, labels: normalizeLabels(fields.labels) },
      updatedAt,
      tailId,
      copies: [...copies],
      author,
    };
    issues.set(issue.externalId, issue);
    return issue;
  }

  function touch(issueExternalId: string, at: Date) {
    const issue = issues.get(issueExternalId);
    if (issue) issues.set(issueExternalId, { ...issue, updatedAt: at });
  }

  function addComment(
    issueExternalId: string,
    body: string,
    author: string,
    tailId: string | null = null,
  ): ExternalComment {
    const now = tick();
    const comment: ExternalComment = {
      externalId: String(nextComment++),
      issueExternalId,
      author,
      body,
      url: `${web}/issues/${issueExternalId}#comment`,
      createdAt: now,
      updatedAt: now,
      tailId,
    };
    comments.set(issueExternalId, [...(comments.get(issueExternalId) ?? []), comment]);
    touch(issueExternalId, now);
    return comment;
  }

  function check() {
    if (failWith) throw failWith;
    if (repositoryGone) throw new ProviderError('not_found', 'The fake repository is gone.');
  }

  function requireIssue(externalId: string) {
    if (!issues.has(externalId))
      throw new ProviderError('not_found', `No fake issue ${externalId}.`);
  }

  const byUpdate = (a: ExternalIssue, b: ExternalIssue) =>
    a.updatedAt.getTime() - b.updatedAt.getTime() || a.number - b.number;

  const provider: IssueProvider = {
    kind: 'github',
    closingSyntax: { keywords: ['closes', 'fixes'], case: 'any', lists: false },
    verifyWebhook: ({ request, secret }) => request.headers.get('x-signature') === secret,
    parseWebhook: ({ request }) => {
      const body = JSON.parse(request.rawBody) as {
        issue: string;
        comment?: string;
        pull_request?: string;
      };
      if (body.pull_request) return { kind: 'pull_request', externalId: body.pull_request };
      return body.comment
        ? { kind: 'comment', issueExternalId: body.issue, externalId: body.comment }
        : { kind: 'issue', externalId: body.issue };
    },
    async getIssue({ externalId }) {
      if (failWith) throw failWith;
      return repositoryGone ? null : (issues.get(externalId) ?? null);
    },
    async listIssuePage({ since, page, openOnly }) {
      check();
      const matching = [...issues.values()]
        .filter((issue) => !since || issue.updatedAt >= since)
        .filter((issue) => !openOnly || issue.fields.state === 'open')
        .sort(byUpdate);
      const rows = matching.slice((page - 1) * pageSize, page * pageSize);
      return {
        issues: rows,
        lastUpdatedAt: rows.at(-1)?.updatedAt ?? null,
        full: rows.length === pageSize,
      };
    },
    async listRecentIssues() {
      check();
      return [...issues.values()].sort((a, b) => b.number - a.number).slice(0, 50);
    },
    async checkRepository() {
      if (repositoryGone) {
        throw new ProviderError('repository_not_found', 'The fake repository was deleted.');
      }
    },
    webhookUrl: ({ origin, integrationId }) => `${origin}/webhooks/gitlab/${integrationId}`,
    ensureWebhook: async () => 'managed',
    async getWebhookStatus() {
      check();
      return webhookStatus;
    },
    issueUrlPrefix: () => `${web}/issues/`,
    async createIssue({ fields, tailId, copies }) {
      check();
      const issue = store(nextNumber++, fields, tick(), tailId, FAKE_BOT, copies);
      writes.push({ kind: 'createIssue', externalId: issue.externalId });
      return issue;
    },
    async updateIssue({ externalId, patch, copies }) {
      check();
      requireIssue(externalId);
      const current = issues.get(externalId) as ExternalIssue;
      writes.push({ kind: 'updateIssue', externalId });
      const body = patch.body !== undefined;
      return store(
        current.number,
        { ...current.fields, ...patch },
        tick(),
        body ? null : current.tailId,
        current.author,
        body ? copies : current.copies,
      );
    },
    async getPullRequest({ externalId }) {
      check();
      if (pullRequestsForbidden) throw pullRequestsForbidden;
      return pullRequests.get(externalId) ?? null;
    },
    async *listPullRequestsUpdatedSince({ since }) {
      check();
      if (pullRequestsForbidden) throw pullRequestsForbidden;
      const recent = [...pullRequests.values()].filter((pr) => pr.updatedAt >= since);
      yield* recent.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    },
    async listComments({ issueExternalId }) {
      check();
      requireIssue(issueExternalId);
      return comments.get(issueExternalId) ?? [];
    },
    async createComment({ issueExternalId, body, tailId }) {
      check();
      requireIssue(issueExternalId);
      const comment = addComment(issueExternalId, body, 'tail-bot', tailId);
      writes.push({ kind: 'createComment', externalId: comment.externalId });
      return comment;
    },
    async updateComment({ externalId }) {
      throw new Error(`The fake provider does not edit comments (${externalId}).`);
    },
  };

  return {
    provider,
    issues,
    comments,
    writes,
    /** An issue someone opened on the provider. */
    open(fields: Partial<SyncedFields> & { title: string }, updatedAt?: Date) {
      const full = { body: '', state: 'open' as const, labels: [], ...fields };
      return store(nextNumber++, full, tick(updatedAt), null, FAKE_AUTHOR);
    },
    /** An edit someone made on the provider. */
    edit(externalId: string, patch: Partial<SyncedFields>, updatedAt?: Date) {
      const current = issues.get(externalId);
      if (!current) throw new Error(`No fake issue ${externalId}`);
      const tailId = patch.body === undefined ? current.tailId : null;
      return store(current.number, { ...current.fields, ...patch }, tick(updatedAt), tailId);
    },
    /** Someone deleted or transferred the issue. */
    remove(externalId: string) {
      issues.delete(externalId);
      comments.delete(externalId);
    },
    comment: (issueExternalId: string, body: string, author: string) =>
      addComment(issueExternalId, body, author),
    pullRequests,
    /** A pull request someone opened or changed on the provider; numbers start at 100. */
    pullRequest(number: number, fields: PullRequestInput = {}) {
      const current = pullRequests.get(String(number));
      const pr: ExternalPullRequest = {
        title: 'A change',
        body: '',
        sourceBranch: 'main',
        state: 'open',
        issueUrlPrefix: `${web}/issues/`,
        ...current,
        updatedAt: tick(),
        ...fields,
        externalId: String(number),
        number,
        url: `${web}/pull/${number}`,
      };
      pullRequests.set(pr.externalId, pr);
      return pr;
    },
    forbidPullRequests(error: ProviderError | null) {
      pullRequestsForbidden = error;
    },
    fail(error: ProviderError | null) {
      failWith = error;
    },
    deleteRepository() {
      repositoryGone = true;
    },
    setWebhookStatus(status: WebhookStatus) {
      webhookStatus = status;
    },
  };
}

export type FakeProvider = ReturnType<typeof fakeProvider>;

/** One provider over several fake repositories, each call answered by the one its connection names. */
export function fakeRepositories(fakes: Record<string, FakeProvider>): IssueProvider {
  const pick = (input: { connection: { repo: string } }) => {
    const fake = fakes[input.connection.repo];
    if (!fake) throw new Error(`No fake repository ${input.connection.repo}.`);
    return fake.provider;
  };
  const base = Object.values(fakes)[0]?.provider;
  if (!base) throw new Error('fakeRepositories needs at least one repository.');
  return {
    ...base,
    getIssue: (input) => pick(input).getIssue(input),
    listIssuePage: (input) => pick(input).listIssuePage(input),
    listRecentIssues: (input) => pick(input).listRecentIssues(input),
    checkRepository: (input) => pick(input).checkRepository(input),
    getWebhookStatus: (input) => pick(input).getWebhookStatus(input),
    issueUrlPrefix: (connection) => pick({ connection }).issueUrlPrefix(connection),
    createIssue: (input) => pick(input).createIssue(input),
    updateIssue: (input) => pick(input).updateIssue(input),
    getPullRequest: (input) => pick(input).getPullRequest(input),
    listPullRequestsUpdatedSince: (input) => pick(input).listPullRequestsUpdatedSince(input),
    listComments: (input) => pick(input).listComments(input),
    createComment: (input) => pick(input).createComment(input),
    updateComment: (input) => pick(input).updateComment(input),
  };
}

import {
  type ExternalAuthor,
  issueRef,
  type MilestoneFields,
  normalizeLabels,
  normalizeRefs,
  OPTIONAL_SYNCED_FIELDS,
  type OptionalSyncedField,
  type RemoteFields,
  type SyncedFields,
  type SyncedRelations,
} from '@tail/domain';
import {
  type ExternalComment,
  type ExternalIssue,
  type ExternalMilestone,
  type ExternalPullRequest,
  type IssueProvider,
  ProviderError,
  type RelationSupport,
  type WebhookStatus,
} from '../providers/types.ts';

type PullRequestInput = Partial<Omit<ExternalPullRequest, 'externalId' | 'number' | 'url'>>;

/** Who opens issues on the fake provider, and the token's own account that Tail pushes as. */
export const FAKE_AUTHOR: ExternalAuthor = {
  name: 'octocat',
  url: 'https://github.example/octocat',
};
const FAKE_BOT: ExternalAuthor = { name: 'tail-bot', url: 'https://github.example/tail-bot' };

type Write =
  | 'createIssue'
  | 'updateIssue'
  | 'updateRelations'
  | 'createComment'
  | 'updateComment'
  | 'createMilestone'
  | 'updateMilestone';

const EMPTY_PLANNING = { closeReason: null, milestone: null, dueDate: null, estimate: null };

/** GitHub's relations: sub-issues under the same owner, and blockers. */
export const GITHUB_LIKE: RelationSupport = { parent: 'owner', blockedBy: 'instance' };

/**
 * An in-memory provider for sync tests. The webhook secret is sent as the signature. Listings
 * page `pageSize` issues at a time, so checkpointed polls are exercised with few issues.
 * `carries` lists the optional fields it has, like GitLab with due dates and weight; the rest
 * are left out of every read. `ignores` lists fields it reads but drops on write, leaving them
 * out of the write's answer, like a GitLab that refuses weight.
 */
export function fakeProvider(
  options: {
    pageSize?: number;
    repo?: string;
    carries?: readonly OptionalSyncedField[];
    ignores?: readonly OptionalSyncedField[];
    relations?: RelationSupport;
    /** Refuses blocking links like a GitLab tier without them. */
    refuseBlocking?: boolean;
  } = {},
) {
  const pageSize = options.pageSize ?? 100;
  const carries = new Set(options.carries ?? OPTIONAL_SYNCED_FIELDS);
  const ignores = new Set(options.ignores ?? []);
  const milestones = new Map<string, ExternalMilestone>();
  let nextMilestone = 500;
  const repo = options.repo ?? 'acme/app';
  const web = `https://github.example/${repo}`;
  const support = options.relations ?? { parent: null, blockedBy: null };
  const relations = new Map<string, SyncedRelations>();
  const duplicates = new Map<string, string>();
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

  function carried(fields: RemoteFields, dropped: ReadonlySet<OptionalSyncedField> = new Set()) {
    const out: RemoteFields = {
      ...EMPTY_PLANNING,
      ...fields,
      labels: normalizeLabels(fields.labels),
    };
    if (out.state === 'open') out.closeReason = null;
    for (const field of OPTIONAL_SYNCED_FIELDS) {
      if (!carries.has(field) || dropped.has(field)) delete out[field];
    }
    return out;
  }

  const milestoneTitled = (title: string | null) =>
    title === null ? undefined : [...milestones.values()].find((m) => m.fields.title === title);

  function store(
    number: number,
    fields: RemoteFields,
    updatedAt: Date,
    tailId: string | null = null,
    author: ExternalAuthor | null = issues.get(String(number))?.author ?? null,
    copies: readonly string[] = issues.get(String(number))?.copies ?? [],
  ): ExternalIssue {
    const issue: ExternalIssue = {
      externalId: String(number),
      number,
      url: `${web}/issues/${number}`,
      fields: carried(fields),
      milestoneId: milestoneTitled(fields.milestone)?.externalId ?? null,
      stateReason: fields.state === 'closed' ? (fields.closeReason ?? 'completed') : null,
      updatedAt,
      tailId,
      copies: [...copies],
      author,
      ...((support.parent || support.blockedBy) && { relations: readRelations(String(number)) }),
    };
    issues.set(issue.externalId, issue);
    return issue;
  }

  function readRelations(externalId: string): Partial<SyncedRelations> {
    const current = relations.get(externalId) ?? { parent: null, blockedBy: [] };
    return {
      ...(support.parent && { parent: current.parent }),
      ...(support.blockedBy && { blockedBy: current.blockedBy }),
    };
  }

  function relate(externalId: string, patch: Partial<SyncedRelations>, at?: Date) {
    const current = relations.get(externalId) ?? { parent: null, blockedBy: [] };
    relations.set(externalId, {
      parent: patch.parent === undefined ? current.parent : patch.parent,
      blockedBy: normalizeRefs(patch.blockedBy ?? current.blockedBy),
    });
    const issue = issues.get(externalId);
    if (!issue) throw new Error(`No fake issue ${externalId}`);
    return store(issue.number, issue.fields, tick(at), issue.tailId);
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

  function saveMilestone(externalId: string, fields: MilestoneFields, at?: Date) {
    const milestone: ExternalMilestone = {
      externalId,
      url: `${web}/milestone/${externalId}`,
      fields,
      updatedAt: tick(at),
    };
    milestones.set(externalId, milestone);
    return milestone;
  }

  /** Sync must name the provider's own milestone for the title it sets. */
  function assertMilestone(title: string | null, milestoneId: string | null) {
    const expected = milestoneTitled(title)?.externalId ?? null;
    if (expected !== milestoneId) {
      throw new Error(
        `Milestone "${title}" is ${expected} on the fake, but sync sent ${milestoneId}.`,
      );
    }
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
    async createIssue({ fields, tailId, copies, milestoneId }) {
      check();
      assertMilestone(fields.milestone, milestoneId);
      const kept = Object.fromEntries([...ignores].map((field) => [field, EMPTY_PLANNING[field]]));
      const issue = store(nextNumber++, { ...fields, ...kept }, tick(), tailId, FAKE_BOT, copies);
      writes.push({ kind: 'createIssue', externalId: issue.externalId });
      return { ...issue, fields: carried(issue.fields, ignores) };
    },
    async updateIssue({ externalId, patch, copies, milestoneId, duplicateOf }) {
      check();
      requireIssue(externalId);
      if (patch.milestone !== undefined) assertMilestone(patch.milestone, milestoneId ?? null);
      const current = issues.get(externalId) as ExternalIssue;
      writes.push({ kind: 'updateIssue', externalId });
      if (duplicateOf) duplicates.set(externalId, duplicateOf);
      const body = patch.body !== undefined;
      const accepted = Object.fromEntries(
        Object.entries(patch).filter(
          ([field]) =>
            !ignores.has(field as OptionalSyncedField) &&
            (carries.has(field as OptionalSyncedField) ||
              !OPTIONAL_SYNCED_FIELDS.includes(field as OptionalSyncedField)),
        ),
      );
      const issue = store(
        current.number,
        { ...current.fields, ...accepted },
        tick(),
        body ? null : current.tailId,
        current.author,
        body ? copies : current.copies,
      );
      return { ...issue, fields: carried(issue.fields, ignores) };
    },
    async listMilestones() {
      check();
      return [...milestones.values()];
    },
    async createMilestone({ fields }) {
      check();
      const milestone = saveMilestone(String(nextMilestone++), fields);
      writes.push({ kind: 'createMilestone', externalId: milestone.externalId });
      return milestone;
    },
    async updateMilestone({ externalId, patch }) {
      check();
      const current = milestones.get(externalId);
      if (!current) throw new ProviderError('not_found', `No fake milestone ${externalId}.`);
      writes.push({ kind: 'updateMilestone', externalId });
      return saveMilestone(externalId, { ...current.fields, ...patch });
    },
    relationSupport: () => support,
    async updateRelations({ externalId, patch }) {
      check();
      requireIssue(externalId);
      writes.push({ kind: 'updateRelations', externalId });
      if (patch.blockedBy && options.refuseBlocking) {
        throw new ProviderError('unsupported', 'Blocking links need GitLab Premium or Ultimate.');
      }
      const current = relations.get(externalId) ?? { parent: null, blockedBy: [] };
      const blockedBy = patch.blockedBy
        ? [
            ...current.blockedBy.filter((ref) => !patch.blockedBy?.remove.includes(ref)),
            ...patch.blockedBy.add,
          ]
        : undefined;
      relate(externalId, {
        ...(patch.parent && { parent: patch.parent.to }),
        ...(blockedBy && { blockedBy }),
      });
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

    async listIssueTemplateFiles() {
      return [];
    },
  };

  return {
    provider,
    issues,
    comments,
    writes,
    /** An issue someone opened on the provider. */
    open(fields: Partial<SyncedFields> & { title: string }, updatedAt?: Date) {
      const full = { body: '', state: 'open' as const, labels: [], milestone: null, ...fields };
      return store(nextNumber++, full, tick(updatedAt), null, FAKE_AUTHOR);
    },
    /** An edit someone made on the provider. */
    edit(externalId: string, patch: Partial<SyncedFields>, updatedAt?: Date) {
      const current = issues.get(externalId);
      if (!current) throw new Error(`No fake issue ${externalId}`);
      const tailId = patch.body === undefined ? current.tailId : null;
      return store(current.number, { ...current.fields, ...patch }, tick(updatedAt), tailId);
    },
    milestones,
    /** A milestone someone made on the provider. */
    milestone(fields: Partial<MilestoneFields> & { title: string }, updatedAt?: Date) {
      const full = { description: '', dueDate: null, state: 'open' as const, ...fields };
      return saveMilestone(String(nextMilestone++), full, updatedAt);
    },
    /** An edit someone made to a milestone on the provider. */
    editMilestone(externalId: string, patch: Partial<MilestoneFields>, updatedAt?: Date) {
      const current = milestones.get(externalId);
      if (!current) throw new Error(`No fake milestone ${externalId}`);
      return saveMilestone(externalId, { ...current.fields, ...patch }, updatedAt);
    },
    /** A parent or blockers someone set on the provider, as references. */
    relate: (externalId: string, patch: Partial<SyncedRelations>, at?: Date) =>
      relate(externalId, patch, at),
    /** The reference to one of this repository's issues. */
    ref: (number: number) => issueRef(repo, number),
    /** What Tail closed each issue as a duplicate of. */
    duplicates,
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
    listMilestones: (input) => pick(input).listMilestones(input),
    createMilestone: (input) => pick(input).createMilestone(input),
    updateMilestone: (input) => pick(input).updateMilestone(input),
    relationSupport: (connection) => pick({ connection }).relationSupport(connection),
    updateRelations: (input) => pick(input).updateRelations(input),
    getPullRequest: (input) => pick(input).getPullRequest(input),
    listPullRequestsUpdatedSince: (input) => pick(input).listPullRequestsUpdatedSince(input),
    listComments: (input) => pick(input).listComments(input),
    createComment: (input) => pick(input).createComment(input),
    updateComment: (input) => pick(input).updateComment(input),
    listIssueTemplateFiles: (input) => pick(input).listIssueTemplateFiles(input),
  };
}

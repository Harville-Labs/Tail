import {
  type ExternalAuthor,
  type IssueType,
  issueRef,
  normalizeLabels,
  normalizeLogins,
  normalizeRefs,
  OPTIONAL_SYNCED_FIELDS,
  type OptionalSyncedField,
  type RemoteFields,
  type SyncedFields,
  type SyncedRelations,
} from "@tail/domain";
import { z } from "zod";
import {
  type ExternalIssue,
  type ExternalPullRequest,
  type IssueGone,
  type IssueProvider,
  ProviderError,
  type RelationSupport,
  type WebhookStatus,
} from "../providers/types.ts";
import { fakeComments } from "./fake-comments.ts";
import { fakeLabels } from "./fake-labels.ts";
import { fakeMilestones } from "./fake-milestones.ts";
import { fakePeople } from "./fake-people.ts";

export { fakeRepositories } from "./fake-repositories.ts";

type PullRequestInput = Partial<Omit<ExternalPullRequest, "externalId" | "number" | "url">>;

/** Who opens issues on the fake provider, and the token's own account that Tail pushes as. */
export const FAKE_AUTHOR: ExternalAuthor = {
  name: "octocat",
  url: "https://github.example/octocat",
};
const FAKE_BOT: ExternalAuthor = { name: "tail-bot", url: "https://github.example/tail-bot" };

const FakeWebhook = z.union([
  z.object({ event: z.enum(["labels", "milestones"]) }),
  z.object({ pull_request: z.string() }),
  z.object({ issue: z.string(), comment: z.string().optional() }),
]);

type Write =
  | "createIssue"
  | "updateIssue"
  | "updateRelations"
  | "createComment"
  | "updateComment"
  | "deleteComment"
  | "deleteIssue"
  | "createMilestone"
  | "updateMilestone"
  | "deleteMilestone"
  | "createLabel"
  | "updateLabel"
  | "deleteLabel";

const EMPTY_PLANNING = {
  closeReason: null,
  milestone: null,
  dueDate: null,
  estimate: null,
  assignees: [] as string[],
  type: null,
};

/** GitHub's relations: sub-issues under the same owner, and blockers. */
export const GITHUB_LIKE: RelationSupport = { parent: "owner", blockedBy: "instance" };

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
    /** The Tail issue types the repository has; every one by default. */
    types?: readonly IssueType[];
  } = {},
) {
  const pageSize = options.pageSize ?? 100;
  const carries = new Set(options.carries ?? OPTIONAL_SYNCED_FIELDS);
  const ignores = new Set(options.ignores ?? []);
  const repo = options.repo ?? "acme/app";
  const web = `https://github.example/${repo}`;
  const support = options.relations ?? { parent: null, blockedBy: null };
  const relations = new Map<string, SyncedRelations>();
  const duplicates = new Map<string, string>();
  const issues = new Map<string, ExternalIssue>();
  const gone = new Map<string, IssueGone>();
  const pullRequests = new Map<string, ExternalPullRequest>();
  const writes: { kind: Write; externalId: string }[] = [];
  let pullRequestsForbidden: ProviderError | null = null;
  let repositoryGone = false;
  let webhookStatus: WebhookStatus = { state: "unknown" };
  let nextNumber = 1;
  let failWith: ProviderError | null = null;
  let goneFails: ProviderError | null = null;
  let refusesDeletes = false;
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
      assignees: normalizeLogins(fields.assignees ?? []),
    };
    if (out.state === "open") out.closeReason = null;
    for (const field of OPTIONAL_SYNCED_FIELDS) {
      if (!carries.has(field) || dropped.has(field)) delete out[field];
    }
    return out;
  }

  function store(
    number: number,
    fields: RemoteFields,
    updatedAt: Date,
    tailId: string | null = null,
    author: ExternalAuthor | null = issues.get(String(number))?.author ?? null,
    copies: readonly string[] = issues.get(String(number))?.copies ?? [],
  ): ExternalIssue {
    labelParts.ensure(fields.labels);
    const issue: ExternalIssue = {
      externalId: String(number),
      number,
      url: `${web}/issues/${number}`,
      fields: carried(fields),
      milestoneId: planning.titled(fields.milestone)?.externalId ?? null,
      stateReason: fields.state === "closed" ? (fields.closeReason ?? "completed") : null,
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

  function check() {
    if (failWith) throw failWith;
    if (repositoryGone) throw new ProviderError("not_found", "The fake repository is gone.");
  }

  const record = (kind: string, externalId: string) =>
    writes.push({ kind: kind as Write, externalId });

  /** Changes issues in place, as a provider does when a label or milestone changes under them. */
  function rewrite(change: (fields: RemoteFields) => RemoteFields | null) {
    for (const [externalId, issue] of issues) {
      const fields = change(issue.fields);
      if (!fields) continue;
      const milestoneId = planning.titled(fields.milestone)?.externalId ?? null;
      issues.set(externalId, { ...issue, fields: carried(fields), milestoneId });
    }
  }

  const planning = fakeMilestones({
    web,
    tick,
    check,
    record,
    clear: (title) =>
      rewrite((fields) => (fields.milestone === title ? { ...fields, milestone: null } : null)),
  });
  const labelParts = fakeLabels({
    check,
    record,
    relabel: (from, to) =>
      rewrite((fields) =>
        fields.labels.includes(from)
          ? {
              ...fields,
              labels: [...fields.labels.filter((name) => name !== from), ...(to ? [to] : [])],
            }
          : null,
      ),
  });

  function requireIssue(externalId: string) {
    if (!issues.has(externalId))
      throw new ProviderError("not_found", `No fake issue ${externalId}.`);
  }

  const commentParts = fakeComments({
    web,
    tick,
    check,
    record,
    requireIssue,
    touch,
    refusesDeletes: () => refusesDeletes,
  });
  const people = fakePeople({ ...(options.types && { types: options.types }) });

  /** Takes the issue away, saying why for `issueGone`. */
  function take(externalId: string, why: IssueGone) {
    issues.delete(externalId);
    commentParts.comments.delete(externalId);
    gone.set(externalId, why);
  }

  const byUpdate = (a: ExternalIssue, b: ExternalIssue) =>
    a.updatedAt.getTime() - b.updatedAt.getTime() || a.number - b.number;

  const provider: IssueProvider = {
    kind: "github",
    closingSyntax: { keywords: ["closes", "fixes"], case: "any", lists: false },
    verifyWebhook: ({ request, secret }) => request.headers.get("x-signature") === secret,
    parseWebhook: ({ request }) => {
      const body = FakeWebhook.parse(JSON.parse(request.rawBody));
      if ("event" in body) return { kind: body.event };
      if ("pull_request" in body) return { kind: "pull_request", externalId: body.pull_request };
      return body.comment
        ? { kind: "comment", issueExternalId: body.issue, externalId: body.comment }
        : { kind: "issue", externalId: body.issue };
    },
    async getIssue({ externalId }) {
      if (failWith) throw failWith;
      return repositoryGone ? null : (issues.get(externalId) ?? null);
    },
    async listIssuePage({ since, page, openOnly }) {
      check();
      const matching = [...issues.values()]
        .filter((issue) => !since || issue.updatedAt >= since)
        .filter((issue) => !openOnly || issue.fields.state === "open")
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
    async issueGone({ externalId }) {
      check();
      if (goneFails) throw goneFails;
      if (issues.has(externalId)) return null;
      return gone.get(externalId) ?? { kind: "deleted" };
    },
    async deleteIssue({ externalId }) {
      check();
      if (refusesDeletes) return "refused";
      if (issues.has(externalId)) {
        take(externalId, { kind: "deleted" });
        writes.push({ kind: "deleteIssue", externalId });
      }
      return "deleted";
    },
    async checkRepository() {
      if (repositoryGone) {
        throw new ProviderError("repository_not_found", "The fake repository was deleted.");
      }
    },
    webhookUrl: ({ origin, integrationId }) => `${origin}/webhooks/gitlab/${integrationId}`,
    ensureWebhook: async () => "managed",
    async getWebhookStatus() {
      check();
      return webhookStatus;
    },
    issueUrlPrefix: () => `${web}/issues/`,
    async createIssue({ fields, tailId, copies, milestoneId }) {
      check();
      planning.assert(fields.milestone, milestoneId);
      const kept = Object.fromEntries([...ignores].map((field) => [field, EMPTY_PLANNING[field]]));
      const issue = store(
        nextNumber++,
        people.accept({ ...fields, ...kept }),
        tick(),
        tailId,
        FAKE_BOT,
        copies,
      );
      writes.push({ kind: "createIssue", externalId: issue.externalId });
      return { ...issue, fields: carried(issue.fields, ignores) };
    },
    async updateIssue({ externalId, patch, copies, milestoneId, duplicateOf }) {
      check();
      requireIssue(externalId);
      if (patch.milestone !== undefined) planning.assert(patch.milestone, milestoneId ?? null);
      const current = issues.get(externalId) as ExternalIssue;
      writes.push({ kind: "updateIssue", externalId });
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
        { ...current.fields, ...people.accept(accepted) },
        tick(),
        body ? null : current.tailId,
        current.author,
        body ? copies : current.copies,
      );
      return { ...issue, fields: carried(issue.fields, ignores) };
    },
    ...planning.methods,
    ...labelParts.methods,
    ...people.methods,
    relationSupport: () => support,
    async updateRelations({ externalId, patch }) {
      check();
      requireIssue(externalId);
      writes.push({ kind: "updateRelations", externalId });
      if (patch.blockedBy && options.refuseBlocking) {
        throw new ProviderError("unsupported", "Blocking links need GitLab Premium or Ultimate.");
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
    ...commentParts.methods,

    async listIssueTemplateFiles() {
      return [];
    },
  };

  return {
    provider,
    issues,
    comments: commentParts.comments,
    writes,
    /** An issue someone opened on the provider. */
    open(fields: Partial<SyncedFields> & { title: string }, updatedAt?: Date) {
      const full = { body: "", state: "open" as const, labels: [], milestone: null, ...fields };
      return store(nextNumber++, full, tick(updatedAt), null, FAKE_AUTHOR);
    },
    /** An edit someone made on the provider. */
    edit(externalId: string, patch: Partial<SyncedFields>, updatedAt?: Date) {
      const current = issues.get(externalId);
      if (!current) throw new Error(`No fake issue ${externalId}`);
      const tailId = patch.body === undefined ? current.tailId : null;
      return store(current.number, { ...current.fields, ...patch }, tick(updatedAt), tailId);
    },
    /** Logins `canAssign` allows, lowercased. */
    assignable: people.assignable,
    milestones: planning.milestones,
    milestone: planning.milestone,
    editMilestone: planning.editMilestone,
    removeMilestone: planning.removeMilestone,
    labels: labelParts.labels,
    label: labelParts.label,
    editLabel: labelParts.editLabel,
    removeLabel: labelParts.removeLabel,
    /** A parent or blockers someone set on the provider, as references. */
    relate: (externalId: string, patch: Partial<SyncedRelations>, at?: Date) =>
      relate(externalId, patch, at),
    /** The reference to one of this repository's issues. */
    ref: (number: number) => issueRef(repo, number),
    /** What Tail closed each issue as a duplicate of. */
    duplicates,
    /** Someone deleted the issue. */
    remove(externalId: string) {
      take(externalId, { kind: "deleted" });
    },
    /** Someone moved the issue to `repo`, where it is `externalId`, or to a repository not named. */
    transfer(externalId: string, to: { repo: string | null; externalId: string | null }) {
      take(externalId, { kind: "transferred", ...to });
    },
    /** The issue is still there but not synced, like a GitLab issue made confidential. */
    hide(externalId: string) {
      take(externalId, { kind: "hidden" });
    },
    /** Answers `deleteIssue` and `deleteComment` with a refusal, like a GitLab Reporter token. */
    refuseDeletes(refuses = true) {
      refusesDeletes = refuses;
    },
    /** Makes `issueGone` throw, as when the provider fails while Tail asks why an issue is gone. */
    failGone(error: ProviderError | null) {
      goneFails = error;
    },
    comment: (issueExternalId: string, body: string, author: string) =>
      commentParts.add(issueExternalId, body, author),
    editComment: commentParts.edit,
    removeComment: commentParts.remove,
    pullRequests,
    /** A pull request someone opened or changed on the provider; numbers start at 100. */
    pullRequest(number: number, fields: PullRequestInput = {}) {
      const current = pullRequests.get(String(number));
      const pr: ExternalPullRequest = {
        title: "A change",
        body: "",
        sourceBranch: "main",
        state: "open",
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

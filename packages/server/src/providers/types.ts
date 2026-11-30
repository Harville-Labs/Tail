import {
  type ClosingSyntax,
  ExternalAuthor,
  type IssueRef,
  type LabelFields,
  type MilestoneFields,
  type PullRequestState,
  type RemoteFields,
  type SyncedFields,
  type SyncedRelations,
} from '@tail/domain';
import type { TemplateFile } from './issue-template-files.ts';

export type ProviderKind = 'github' | 'gitlab';

export const DEFAULT_BASE_URLS: Record<ProviderKind, string> = {
  github: 'https://api.github.com',
  gitlab: 'https://gitlab.com',
};

/**
 * How a provider call authenticates: a GitLab access token, or a GitHub App installation whose
 * short-lived tokens the GitHub provider mints and caches. The installation is null once it was
 * uninstalled on GitHub.
 */
export type ProviderAuth =
  | { kind: 'token'; token: string }
  | { kind: 'installation'; installationId: number | null };

export type ProviderConnection = {
  baseUrl: string;
  repo: string;
  auth: ProviderAuth;
  /** Fields and relations the provider refused for this repository, which sync stops sending. */
  unsupported?: readonly string[];
};

/**
 * Which issues a provider relation may point at, from this repository: issues in it, in
 * repositories with the same owner, or anywhere on the same instance.
 */
export type RelationReach = 'repository' | 'owner' | 'instance';

/** The relations a provider can read and write for a connection; null where it can't. */
export type RelationSupport = { parent: RelationReach | null; blockedBy: RelationReach | null };

/** A change to an issue's relations on the provider. Blockers not named are left alone. */
export type RelationsPatch = {
  parent?: { from: IssueRef | null; to: IssueRef | null };
  blockedBy?: { add: IssueRef[]; remove: IssueRef[] };
};

/** What `ensureWebhook` did: added one, turned on triggers an older one lacked, found one, or nothing because the provider routes them itself. */
export type WebhookSetup = 'created' | 'updated' | 'exists' | 'managed';

/** How the provider says a closed issue closed. GitHub only; GitLab has no close reason. */
export type ProviderCloseReason = 'completed' | 'not_planned' | 'duplicate';

export type ExternalIssue = {
  externalId: string;
  number: number;
  url: string;
  /** The synced fields, leaving out any the provider doesn't carry. */
  fields: RemoteFields;
  /** The provider's id of the issue's milestone, to find its copy. */
  milestoneId: string | null;
  /**
   * The provider's own close reason, including ones Tail's `closeReason` folds: a GitHub issue
   * closed as a duplicate reads as `not_planned` in `fields`.
   */
  stateReason: ProviderCloseReason | null;
  updatedAt: Date;
  /** The Tail issue this was created from, read from its hidden marker. */
  tailId: string | null;
  /** The URLs of its copies in other repositories, read from Tail's footer. */
  copies: string[];
  /** Who opened it, when the provider still knows. */
  author: ExternalAuthor | null;
  /** The relations the provider read, as references; one it didn't read is left out. */
  relations?: Partial<SyncedRelations>;
};

/** The author a provider response names. A profile URL that isn't http(s) is dropped, not shown. */
export function externalAuthor(name: string | undefined, url: string | undefined) {
  if (!name) return null;
  const withUrl = ExternalAuthor.safeParse({ name, url: url ?? null });
  return withUrl.success
    ? withUrl.data
    : (ExternalAuthor.safeParse({ name, url: null }).data ?? null);
}

/** A repository's milestone. */
export type ExternalMilestone = {
  externalId: string;
  url: string;
  fields: MilestoneFields;
  updatedAt: Date;
};

/**
 * A repository's label. `readOnly` marks one the repository uses but can't change, like a GitLab
 * group label seen from a project.
 */
export type ExternalLabel = {
  externalId: string;
  fields: LabelFields;
  readOnly?: boolean;
};

/**
 * Why `getIssue` found nothing to sync: the issue was deleted, moved to another repository (named
 * when the provider says where, as `owner/name` and the issue's id there), or is still there but
 * not synced, like a confidential GitLab issue.
 */
export type IssueGone =
  | { kind: 'deleted' }
  | { kind: 'transferred'; repo: string | null; externalId: string | null }
  | { kind: 'hidden' };

/** One page of issues by update time, oldest first. Pull requests are left out of `issues`. */
export type IssuePage = {
  issues: ExternalIssue[];
  /** The update time of the last item on the page, pull requests included. */
  lastUpdatedAt: Date | null;
  /** Whether the provider returned a whole page, so another may follow. */
  full: boolean;
};

/** What the provider says about the webhook pointing at Tail, when the token may read it. */
export type WebhookStatus =
  | { state: 'ok' }
  | { state: 'problem'; detail: string }
  | { state: 'unknown' };

export type ExternalComment = {
  externalId: string;
  issueExternalId: string;
  author: string;
  body: string;
  url: string;
  createdAt: Date;
  updatedAt: Date;
  /** The Tail comment this was created from, read from its hidden marker. */
  tailId: string | null;
};

/** A GitHub pull request or GitLab merge request, with the text references are read from. */
export type ExternalPullRequest = {
  externalId: string;
  number: number;
  url: string;
  title: string;
  body: string;
  sourceBranch: string;
  state: PullRequestState;
  /** The web URL of an issue in the same repository, without its number. */
  issueUrlPrefix: string;
  updatedAt: Date;
};

export type WebhookRequest = { headers: Headers; rawBody: string };

export type WebhookEvent =
  | { kind: 'issue'; externalId: string }
  | { kind: 'comment'; issueExternalId: string; externalId: string }
  | { kind: 'pull_request'; externalId: string }
  | { kind: 'labels' }
  | { kind: 'milestones' }
  | { kind: 'ignored'; reason: string };

/**
 * `auth`: the token is refused, so sync stops. `forbidden`: the token works but may not read or
 * write this. `unsupported`: the repository can't take this kind of thing at all, such as
 * blocking links on GitLab Free.
 * `repository_not_found`: the repository is gone or out of the token's reach, so sync stops.
 */
export type ProviderErrorKind =
  | 'auth'
  | 'repository_not_found'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'invalid'
  | 'unavailable'
  | 'unsupported';

export class ProviderError extends Error {
  override name = 'ProviderError';
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    options?: { cause?: unknown; retryAfter?: Date },
  ) {
    super(message, { cause: options?.cause });
    this.retryAfter = options?.retryAfter;
  }
  readonly retryAfter: Date | undefined;
}

type Call = { connection: ProviderConnection; signal?: AbortSignal };

/**
 * One GitHub repository or GitLab project, read and written as plain issue fields. A provider
 * carries no sync logic: the sync service merges against the stored base (ADR 0002). Methods
 * throw `ProviderError` for failures a caller can act on.
 */
export interface IssueProvider {
  readonly kind: ProviderKind;
  /** The keywords this provider closes issues with (GitHub's and GitLab's documented lists). */
  readonly closingSyntax: ClosingSyntax;
  verifyWebhook(input: { request: WebhookRequest; secret: string }): boolean;
  parseWebhook(input: { request: WebhookRequest }): WebhookEvent;
  getIssue(input: Call & { externalId: string }): Promise<ExternalIssue | null>;
  /** Issues updated at or after `since`, oldest first; `openOnly` skips closed ones. */
  listIssuePage(
    input: Call & { since: Date | null; page: number; openOnly: boolean },
  ): Promise<IssuePage>;
  /** The most recently created issues, newest first: one page, for finding a marker. */
  listRecentIssues(input: Call): Promise<ExternalIssue[]>;
  /**
   * Reads why the issue is gone, for a caller that has just checked the repository. Null when the
   * issue is there after all. A failed read throws; it is never taken as a deletion.
   */
  issueGone(input: Call & { externalId: string }): Promise<IssueGone | null>;
  /**
   * Deletes the issue; one already gone counts as deleted. `refused` when the provider does not
   * let Tail delete issues in this repository.
   */
  deleteIssue(input: Call & { externalId: string }): Promise<'deleted' | 'refused'>;
  /** Throws `repository_not_found` when the repository is gone or the token cannot see it. */
  checkRepository(input: Call): Promise<void>;
  getWebhookStatus(input: Call & { url: string }): Promise<WebhookStatus>;
  /** Where this integration's webhooks arrive at Tail. */
  webhookUrl(input: { origin: string; integrationId: string }): string;
  /** Adds Tail's webhook to the repository when it is missing. */
  ensureWebhook(input: Call & { url: string; secret: string }): Promise<WebhookSetup>;
  /** The web URL an issue number is appended to, like `https://github.com/acme/app/issues/`. */
  issueUrlPrefix(connection: Pick<ProviderConnection, 'baseUrl' | 'repo'>): string;
  /**
   * Creates the issue with a footer listing `copies` and a hidden marker naming `tailId`. The
   * footer and marker are Tail's: reads strip them from the body.
   */
  createIssue(
    input: Call & {
      fields: SyncedFields;
      tailId: string;
      copies: readonly string[];
      /** The provider's id of `fields.milestone`, found or created by the sync service. */
      milestoneId: string | null;
    },
  ): Promise<ExternalIssue>;
  /**
   * Writes the patched fields; a patched body is written with a footer listing `copies`. A field
   * the provider doesn't carry is not written. When the patch has a milestone, `milestoneId` is
   * the provider's id for it. A patch that closes the issue names `duplicateOf` when Tail
   * closed it as a duplicate of that issue; a provider that can't record that closes it plainly.
   */
  updateIssue(
    input: Call & {
      externalId: string;
      patch: Partial<SyncedFields>;
      copies: readonly string[];
      milestoneId?: string | null;
      duplicateOf?: IssueRef;
    },
  ): Promise<ExternalIssue>;
  /** Every milestone of the repository, open and closed. */
  listMilestones(input: Call): Promise<ExternalMilestone[]>;
  createMilestone(input: Call & { fields: MilestoneFields }): Promise<ExternalMilestone>;
  updateMilestone(
    input: Call & { externalId: string; patch: Partial<MilestoneFields> },
  ): Promise<ExternalMilestone>;
  /** Deletes the milestone; one already gone counts as deleted. */
  deleteMilestone(input: Call & { externalId: string }): Promise<void>;
  /** Every label of the repository. A failed listing throws; it is never partial. */
  listLabels(input: Call): Promise<ExternalLabel[]>;
  createLabel(input: Call & { fields: LabelFields }): Promise<ExternalLabel>;
  /**
   * Changes the label. `name` is its current name on the provider, which GitHub addresses it by.
   * A new name another label has throws `invalid`.
   */
  updateLabel(
    input: Call & { externalId: string; name: string; patch: Partial<LabelFields> },
  ): Promise<ExternalLabel>;
  /** Deletes the label by id or current name; one already gone counts as deleted. */
  deleteLabel(input: Call & { externalId: string; name: string }): Promise<void>;
  /** Whether `login` may be assigned issues in this repository. */
  canAssign(input: Call & { login: string }): Promise<boolean>;
  /** What relations this provider syncs for the connection. */
  relationSupport(connection: ProviderConnection): RelationSupport;
  /**
   * Changes the issue's parent and blockers. Throws `ProviderError` kind `unsupported` when the
   * repository takes no relations of that kind, such as a GitLab tier without blocking links, and
   * `forbidden` when the provider refuses this one relation.
   */
  updateRelations(input: Call & { externalId: string; patch: RelationsPatch }): Promise<void>;
  getPullRequest(input: Call & { externalId: string }): Promise<ExternalPullRequest | null>;
  /** Pull requests updated at or after `since`, most recently updated first. */
  listPullRequestsUpdatedSince(input: Call & { since: Date }): AsyncIterable<ExternalPullRequest>;
  listComments(input: Call & { issueExternalId: string }): Promise<ExternalComment[]>;
  /** Creates the comment with a hidden marker naming `tailId`. */
  createComment(
    input: Call & { issueExternalId: string; body: string; tailId: string },
  ): Promise<ExternalComment>;
  updateComment(
    input: Call & { issueExternalId: string; externalId: string; body: string },
  ): Promise<ExternalComment>;
  /** Deletes the comment; one already gone counts as deleted. `refused` when not allowed to. */
  deleteComment(
    input: Call & { issueExternalId: string; externalId: string },
  ): Promise<'deleted' | 'refused'>;
  /**
   * The repository's issue template files: `.github/ISSUE_TEMPLATE` on GitHub, and
   * `.gitlab/issue_templates` on GitLab. None when the folder is missing.
   */
  listIssueTemplateFiles(input: Call): Promise<TemplateFile[]>;
}

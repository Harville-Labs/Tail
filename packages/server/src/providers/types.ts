import type { ClosingSyntax, PullRequestState, SyncedFields } from '@tail/domain';

export type ProviderKind = 'github' | 'gitlab';

export const DEFAULT_BASE_URLS: Record<ProviderKind, string> = {
  github: 'https://api.github.com',
  gitlab: 'https://gitlab.com',
};

export type ProviderConnection = {
  baseUrl: string;
  repo: string;
  token: string;
};

export type ExternalIssue = {
  externalId: string;
  number: number;
  url: string;
  fields: SyncedFields;
  updatedAt: Date;
};

export type ExternalComment = {
  externalId: string;
  issueExternalId: string;
  author: string;
  body: string;
  url: string;
  createdAt: Date;
  updatedAt: Date;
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
  | { kind: 'ignored'; reason: string };

/** `auth`: the token is refused, so sync stops. `forbidden`: the token works but may not read this. */
export type ProviderErrorKind =
  | 'auth'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'invalid'
  | 'unavailable';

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
  listIssuesUpdatedSince(input: Call & { since: Date | null }): AsyncIterable<ExternalIssue>;
  createIssue(input: Call & { fields: SyncedFields }): Promise<ExternalIssue>;
  updateIssue(
    input: Call & { externalId: string; patch: Partial<SyncedFields> },
  ): Promise<ExternalIssue>;
  getPullRequest(input: Call & { externalId: string }): Promise<ExternalPullRequest | null>;
  /** Pull requests updated at or after `since`, most recently updated first. */
  listPullRequestsUpdatedSince(input: Call & { since: Date }): AsyncIterable<ExternalPullRequest>;
  listComments(input: Call & { issueExternalId: string }): Promise<ExternalComment[]>;
  createComment(input: Call & { issueExternalId: string; body: string }): Promise<ExternalComment>;
  updateComment(
    input: Call & { issueExternalId: string; externalId: string; body: string },
  ): Promise<ExternalComment>;
}

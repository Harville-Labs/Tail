import type { SyncedFields } from '@tail/domain';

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

export type WebhookRequest = { headers: Headers; rawBody: string };

export type WebhookEvent =
  | { kind: 'issue'; externalId: string }
  | { kind: 'comment'; issueExternalId: string; externalId: string }
  | { kind: 'ignored'; reason: string };

export type ProviderErrorKind = 'auth' | 'not_found' | 'rate_limited' | 'invalid' | 'unavailable';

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
  verifyWebhook(input: { request: WebhookRequest; secret: string }): boolean;
  parseWebhook(input: { request: WebhookRequest }): WebhookEvent;
  getIssue(input: Call & { externalId: string }): Promise<ExternalIssue | null>;
  listIssuesUpdatedSince(input: Call & { since: Date | null }): AsyncIterable<ExternalIssue>;
  createIssue(input: Call & { fields: SyncedFields }): Promise<ExternalIssue>;
  updateIssue(
    input: Call & { externalId: string; patch: Partial<SyncedFields> },
  ): Promise<ExternalIssue>;
  listComments(input: Call & { issueExternalId: string }): Promise<ExternalComment[]>;
  createComment(input: Call & { issueExternalId: string; body: string }): Promise<ExternalComment>;
  updateComment(
    input: Call & { issueExternalId: string; externalId: string; body: string },
  ): Promise<ExternalComment>;
}

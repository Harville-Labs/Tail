import { normalizeLabels, type SyncedFields } from '@tail/domain';
import type {
  ExternalComment,
  ExternalIssue,
  IssueProvider,
  ProviderError,
} from '../providers/types.ts';

type Write = 'createIssue' | 'updateIssue' | 'createComment' | 'updateComment';

/** An in-memory provider for sync tests. The webhook secret is sent as the signature. */
export function fakeProvider() {
  const issues = new Map<string, ExternalIssue>();
  const comments = new Map<string, ExternalComment[]>();
  const writes: { kind: Write; externalId: string }[] = [];
  let nextNumber = 1;
  let nextComment = 1000;
  let failWith: ProviderError | null = null;

  function store(number: number, fields: SyncedFields, updatedAt: Date): ExternalIssue {
    const issue: ExternalIssue = {
      externalId: String(number),
      number,
      url: `https://github.example/acme/app/issues/${number}`,
      fields: { ...fields, labels: normalizeLabels(fields.labels) },
      updatedAt,
    };
    issues.set(issue.externalId, issue);
    return issue;
  }

  function addComment(issueExternalId: string, body: string, author: string): ExternalComment {
    const now = new Date();
    const comment: ExternalComment = {
      externalId: String(nextComment++),
      issueExternalId,
      author,
      body,
      url: `https://github.example/acme/app/issues/${issueExternalId}#comment`,
      createdAt: now,
      updatedAt: now,
    };
    comments.set(issueExternalId, [...(comments.get(issueExternalId) ?? []), comment]);
    return comment;
  }

  function check() {
    if (failWith) throw failWith;
  }

  const provider: IssueProvider = {
    kind: 'github',
    verifyWebhook: ({ request, secret }) => request.headers.get('x-signature') === secret,
    parseWebhook: ({ request }) => {
      const body = JSON.parse(request.rawBody) as { issue: string; comment?: string };
      return body.comment
        ? { kind: 'comment', issueExternalId: body.issue, externalId: body.comment }
        : { kind: 'issue', externalId: body.issue };
    },
    async getIssue({ externalId }) {
      check();
      return issues.get(externalId) ?? null;
    },
    async *listIssuesUpdatedSince({ since }) {
      check();
      for (const issue of issues.values()) {
        if (!since || issue.updatedAt >= since) yield issue;
      }
    },
    async createIssue({ fields }) {
      check();
      const issue = store(nextNumber++, fields, new Date());
      writes.push({ kind: 'createIssue', externalId: issue.externalId });
      return issue;
    },
    async updateIssue({ externalId, patch }) {
      check();
      const current = issues.get(externalId);
      if (!current) throw new Error(`No fake issue ${externalId}`);
      writes.push({ kind: 'updateIssue', externalId });
      return store(current.number, { ...current.fields, ...patch }, new Date());
    },
    async listComments({ issueExternalId }) {
      check();
      return comments.get(issueExternalId) ?? [];
    },
    async createComment({ issueExternalId, body }) {
      check();
      const comment = addComment(issueExternalId, body, 'tail-bot');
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
    writes,
    /** An issue someone opened on the provider. */
    open(fields: Partial<SyncedFields> & { title: string }, updatedAt = new Date()) {
      const full = { body: '', state: 'open' as const, labels: [], ...fields };
      return store(nextNumber++, full, updatedAt);
    },
    /** An edit someone made on the provider at `updatedAt`. */
    edit(externalId: string, patch: Partial<SyncedFields>, updatedAt = new Date()) {
      const current = issues.get(externalId);
      if (!current) throw new Error(`No fake issue ${externalId}`);
      return store(current.number, { ...current.fields, ...patch }, updatedAt);
    },
    comment: addComment,
    fail(error: ProviderError | null) {
      failWith = error;
    },
  };
}

export type FakeProvider = ReturnType<typeof fakeProvider>;

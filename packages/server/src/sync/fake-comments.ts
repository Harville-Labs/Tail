import { type ExternalComment, type IssueProvider, ProviderError } from '../providers/types.ts';
import type { FakeParts } from './fake-milestones.ts';

/**
 * The fake provider's comments. Adding, editing, or deleting one touches its issue's update time,
 * as GitHub and GitLab do, so a poll by update time sees the change.
 */
export function fakeComments(
  parts: Pick<FakeParts, 'tick' | 'check' | 'record'> & {
    web: string;
    refusesDeletes: () => boolean;
    requireIssue: (externalId: string) => void;
    touch: (issueExternalId: string, at: Date) => void;
  },
) {
  const { web, tick, check, record, requireIssue, touch, refusesDeletes } = parts;
  const comments = new Map<string, ExternalComment[]>();
  let next = 1000;

  function add(
    issueExternalId: string,
    body: string,
    author: string,
    tailId: string | null = null,
  ): ExternalComment {
    const now = tick();
    const comment: ExternalComment = {
      externalId: String(next++),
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

  function find(externalId: string): ExternalComment | undefined {
    for (const list of comments.values()) {
      const found = list.find((comment) => comment.externalId === externalId);
      if (found) return found;
    }
    return undefined;
  }

  function edit(externalId: string, body: string): ExternalComment {
    const current = find(externalId);
    if (!current) throw new ProviderError('not_found', `No fake comment ${externalId}.`);
    const now = tick();
    const edited = { ...current, body, updatedAt: now };
    const list = comments.get(current.issueExternalId) ?? [];
    comments.set(
      current.issueExternalId,
      list.map((comment) => (comment.externalId === externalId ? edited : comment)),
    );
    touch(current.issueExternalId, now);
    return edited;
  }

  function remove(externalId: string): boolean {
    const current = find(externalId);
    if (!current) return false;
    const list = comments.get(current.issueExternalId) ?? [];
    comments.set(
      current.issueExternalId,
      list.filter((comment) => comment.externalId !== externalId),
    );
    touch(current.issueExternalId, tick());
    return true;
  }

  const methods = {
    async listComments({ issueExternalId }) {
      check();
      requireIssue(issueExternalId);
      return comments.get(issueExternalId) ?? [];
    },
    async createComment({ issueExternalId, body, tailId }) {
      check();
      requireIssue(issueExternalId);
      const comment = add(issueExternalId, body, 'tail-bot', tailId);
      record('createComment', comment.externalId);
      return comment;
    },
    async updateComment({ externalId, body }) {
      check();
      const edited = edit(externalId, body);
      record('updateComment', externalId);
      return edited;
    },
    async deleteComment({ externalId }) {
      check();
      if (refusesDeletes()) return 'refused';
      if (remove(externalId)) record('deleteComment', externalId);
      return 'deleted';
    },
  } satisfies Partial<IssueProvider>;

  return {
    comments,
    methods,
    add,
    /** An edit someone made to a comment on the provider. */
    edit,
    /** A comment someone deleted on the provider. */
    remove(externalId: string) {
      if (!remove(externalId)) throw new Error(`No fake comment ${externalId}`);
    },
  };
}

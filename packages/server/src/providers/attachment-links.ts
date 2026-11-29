import { absoluteAttachmentLinks, relativeAttachmentLinks } from '@tail/domain';
import type { ProviderRegistry } from './registry.ts';
import type { ExternalComment, ExternalIssue, IssueProvider } from './types.ts';

/**
 * Wraps every provider so bodies leave Tail with absolute attachment links, which GitHub and
 * GitLab can follow, and come back with the relative links Tail stores. The sync service sees
 * the same text on both sides, so the merge base still suppresses echoes.
 */
export function withAttachmentLinks(registry: ProviderRegistry, origin: string): ProviderRegistry {
  const out = (body: string) => absoluteAttachmentLinks(body, origin);
  const back = (body: string) => relativeAttachmentLinks(body, origin);
  const issueIn = (issue: ExternalIssue): ExternalIssue => ({
    ...issue,
    fields: { ...issue.fields, body: back(issue.fields.body) },
  });
  const commentIn = (comment: ExternalComment): ExternalComment => ({
    ...comment,
    body: back(comment.body),
  });

  const wrap = (p: IssueProvider): IssueProvider => ({
    kind: p.kind,
    verifyWebhook: (input) => p.verifyWebhook(input),
    parseWebhook: (input) => p.parseWebhook(input),
    async getIssue(input) {
      const issue = await p.getIssue(input);
      return issue && issueIn(issue);
    },
    async *listIssuesUpdatedSince(input) {
      for await (const issue of p.listIssuesUpdatedSince(input)) yield issueIn(issue);
    },
    async createIssue(input) {
      return issueIn(
        await p.createIssue({
          ...input,
          fields: { ...input.fields, body: out(input.fields.body) },
        }),
      );
    },
    async updateIssue(input) {
      const patch =
        input.patch.body === undefined
          ? input.patch
          : { ...input.patch, body: out(input.patch.body) };
      return issueIn(await p.updateIssue({ ...input, patch }));
    },
    async listComments(input) {
      return (await p.listComments(input)).map(commentIn);
    },
    async createComment(input) {
      return commentIn(await p.createComment({ ...input, body: out(input.body) }));
    },
    async updateComment(input) {
      return commentIn(await p.updateComment({ ...input, body: out(input.body) }));
    },
  });

  return { get: (kind) => wrap(registry.get(kind)) };
}

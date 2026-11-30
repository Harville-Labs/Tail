import type { Octokit } from '@octokit/rest';
import { ISSUE_TYPES, type IssueType, writeDescription } from '@tail/domain';
import { z } from 'zod';
import { call, parse } from './github-client.ts';
import { toIssue } from './github-records.ts';
import { duplicateClose, githubRelationSupport } from './github-relations.ts';
import { type IssueProvider, type ProviderConnection, ProviderError } from './types.ts';

/** An authenticated client for one repository, with the app's own login. */
export type IssueClient = (
  connection: ProviderConnection,
  signal?: AbortSignal,
) => Promise<{ octokit: Octokit; owner: string; repo: string; bot: string | null }>;

/** GitHub keeps at most 10 assignees on an issue. */
const MAX_ASSIGNEES = 10;

const RepositoryIssueType = z.object({ name: z.string(), is_enabled: z.boolean().optional() });

const isNotFound = (error: unknown) => error instanceof ProviderError && error.kind === 'not_found';

/**
 * The repository's name for each Tail issue type it has. Issue types belong to organizations, so
 * a personal repository or a GitHub Enterprise Server without them answers none.
 */
async function repositoryTypes(
  octokit: Octokit,
  owner: string,
  repo: string,
): Promise<Map<IssueType, string>> {
  let data: unknown;
  try {
    ({ data } = await call(() =>
      octokit.request('GET /repos/{owner}/{repo}/issue-types', { owner, repo }),
    ));
  } catch (error) {
    if (isNotFound(error)) return new Map();
    throw error;
  }
  const types = new Map<IssueType, string>();
  for (const row of parse(z.array(RepositoryIssueType), data)) {
    const type = ISSUE_TYPES.find((name) => name === row.name.toLowerCase());
    if (type && row.is_enabled !== false) types.set(type, row.name);
  }
  return types;
}

/**
 * The issue type to write. A Tail type the repository lacks clears the type, which reads back as
 * no type Tail knows, so the merge never takes it as a change. A repository without issue types
 * gets nothing.
 */
async function typeBody(
  octokit: Octokit,
  owner: string,
  repo: string,
  type: IssueType | null | undefined,
): Promise<{ type?: string | null }> {
  if (type === undefined || type === null) return {};
  const types = await repositoryTypes(octokit, owner, repo);
  return types.size === 0 ? {} : { type: types.get(type) ?? null };
}

const assigneeBody = (assignees: readonly string[] | undefined) =>
  assignees === undefined ? {} : { assignees: assignees.slice(0, MAX_ASSIGNEES) };

/** Creating and updating issues, and checking who may be assigned. */
export function githubIssueWriteMethods(client: IssueClient) {
  return {
    async createIssue({ connection, signal, fields, tailId, copies, milestoneId }) {
      const { octokit, owner, repo, bot } = await client(connection, signal);
      const type = await typeBody(octokit, owner, repo, fields.type);
      const { data } = await call(() =>
        octokit.rest.issues.create({
          owner,
          repo,
          title: fields.title,
          body: writeDescription(fields.body, { copies, tailId }),
          labels: fields.labels,
          ...(milestoneId !== null && { milestone: Number(milestoneId) }),
          ...(fields.assignees && fields.assignees.length > 0 && assigneeBody(fields.assignees)),
          ...type,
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
      const type = await typeBody(octokit, owner, repo, patch.type);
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
          ...assigneeBody(patch.assignees),
          ...type,
        }),
      );
      return toIssue(data, bot);
    },

    async canAssign({ connection, signal, login }) {
      const { octokit, owner, repo } = await client(connection, signal);
      try {
        await call(() =>
          octokit.rest.issues.checkUserCanBeAssigned({ owner, repo, assignee: login }),
        );
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
  } satisfies Partial<IssueProvider>;
}

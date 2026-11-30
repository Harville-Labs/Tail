import type { Octokit } from '@octokit/rest';
import type { LabelFields } from '@tail/domain';
import { z } from 'zod';
import { call, parse } from './github-client.ts';
import {
  type ExternalLabel,
  type IssueProvider,
  type ProviderConnection,
  ProviderError,
} from './types.ts';

/** An authenticated client for one repository. */
export type RepositoryClient = (
  connection: ProviderConnection,
  signal?: AbortSignal,
) => Promise<{ octokit: Octokit; owner: string; repo: string }>;

const Label = z.object({
  id: z.number().int(),
  name: z.string(),
  color: z.string(),
  description: z.string().nullish(),
});

const HEX = /^[0-9a-f]{6}$/i;

function toLabel(data: unknown): ExternalLabel {
  const label = parse(Label, data);
  return {
    externalId: String(label.id),
    fields: {
      name: label.name,
      color: HEX.test(label.color) ? `#${label.color.toLowerCase()}` : '#8b8d98',
      description: label.description ?? '',
    },
  };
}

/** GitHub writes colors without the leading `#`. */
function labelBody(patch: Partial<LabelFields>) {
  return {
    ...(patch.color !== undefined && { color: patch.color.slice(1) }),
    ...(patch.description !== undefined && { description: patch.description }),
  };
}

const isGone = (error: unknown) => error instanceof ProviderError && error.kind === 'not_found';

/** Labels through `/repos/{owner}/{repo}/labels`, which address a label by its name. */
export function githubLabelMethods(client: RepositoryClient) {
  return {
    async listLabels({ connection, signal }) {
      const { octokit, owner, repo } = await client(connection, signal);
      const rows = await call(() =>
        octokit.paginate(octokit.rest.issues.listLabelsForRepo, { owner, repo, per_page: 100 }),
      );
      return rows.map(toLabel);
    },

    async createLabel({ connection, signal, fields }) {
      const { octokit, owner, repo } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.createLabel({ owner, repo, name: fields.name, ...labelBody(fields) }),
      );
      return toLabel(data);
    },

    async updateLabel({ connection, signal, name, patch }) {
      const { octokit, owner, repo } = await client(connection, signal);
      const { data } = await call(() =>
        octokit.rest.issues.updateLabel({
          owner,
          repo,
          name,
          ...(patch.name !== undefined && { new_name: patch.name }),
          ...labelBody(patch),
        }),
      );
      return toLabel(data);
    },

    async deleteLabel({ connection, signal, name }) {
      const { octokit, owner, repo } = await client(connection, signal);
      try {
        await call(() => octokit.rest.issues.deleteLabel({ owner, repo, name }));
      } catch (error) {
        if (!isGone(error)) throw error;
      }
    },

    async deleteMilestone({ connection, signal, externalId }) {
      const { octokit, owner, repo } = await client(connection, signal);
      try {
        await call(() =>
          octokit.rest.issues.deleteMilestone({
            owner,
            repo,
            milestone_number: Number(externalId),
          }),
        );
      } catch (error) {
        if (!isGone(error)) throw error;
      }
    },
  } satisfies Partial<IssueProvider>;
}

import type { LabelFields } from '@tail/domain';
import { z } from 'zod';
import type { gitlabApi } from './gitlab-api.ts';
import { milestonePath, parse } from './gitlab-records.ts';
import {
  type ExternalLabel,
  type IssueProvider,
  type ProviderConnection,
  ProviderError,
} from './types.ts';

export type ProjectApi = (
  connection: ProviderConnection,
  signal?: AbortSignal,
) => ReturnType<typeof gitlabApi>;

const Label = z.object({
  id: z.number().int(),
  name: z.string(),
  color: z.string(),
  description: z.string().nullish(),
  is_project_label: z.boolean().optional(),
});

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * A group label shows in the project's listing, but only the group can change it. GitLab allows
 * longer descriptions than GitHub, which Tail holds to, so the rest is not read.
 */
function toLabel(data: unknown): ExternalLabel {
  const label = parse(Label, data);
  return {
    externalId: String(label.id),
    fields: {
      name: label.name,
      color: HEX.test(label.color) ? label.color.toLowerCase() : '#8b8d98',
      description: (label.description ?? '').slice(0, 100),
    },
    ...(label.is_project_label === false && { readOnly: true }),
  };
}

const labelPath = (externalId: string) => {
  if (!/^\d+$/.test(externalId)) {
    throw new ProviderError('invalid', `"${externalId}" is not a GitLab label id.`);
  }
  return `/labels/${externalId}`;
};

const labelBody = (patch: Partial<LabelFields>) => ({
  ...(patch.color !== undefined && { color: patch.color }),
  ...(patch.description !== undefined && { description: patch.description }),
});

export async function unlessGone(work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof ProviderError && error.kind === 'not_found')) throw error;
  }
}

/** Project labels and milestone deletion through `/projects/:id/labels` and `/milestones`. */
export function gitlabLabelMethods(api: ProjectApi) {
  return {
    async listLabels({ connection, signal }) {
      const labels: ExternalLabel[] = [];
      for await (const page of api(connection, signal).pages('/labels', {})) {
        for (const data of page) labels.push(toLabel(data));
      }
      return labels;
    },

    async createLabel({ connection, signal, fields }) {
      const { data } = await api(connection, signal).post('/labels', {
        name: fields.name,
        ...labelBody(fields),
      });
      return toLabel(data);
    },

    async updateLabel({ connection, signal, externalId, patch }) {
      const { data } = await api(connection, signal).put(labelPath(externalId), {
        ...(patch.name !== undefined && { new_name: patch.name }),
        ...labelBody(patch),
      });
      return toLabel(data);
    },

    async deleteLabel({ connection, signal, externalId }) {
      const path = labelPath(externalId);
      await unlessGone(() => api(connection, signal).delete(path));
    },

    async deleteMilestone({ connection, signal, externalId }) {
      const path = milestonePath(externalId);
      await unlessGone(() => api(connection, signal).delete(path));
    },
  } satisfies Partial<IssueProvider>;
}

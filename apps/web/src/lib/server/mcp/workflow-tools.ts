import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StatusCategory } from '@tail/domain';
import { z } from 'zod';
import { labelsOutput, statusesOutput } from './format.ts';
import { labelByName, projectByKey, statusByName, type ToolContext } from './lookup.ts';
import {
  ADD,
  CHANGE,
  canWrite,
  color,
  labelDescription,
  labelName,
  projectKey,
  READ,
  REMOVE,
  respond,
  statusName,
} from './tool-kit.ts';

const newName = z.string().min(1).max(64);

/** Labels and statuses: reading them, and managing them as a maintainer. */
export function registerWorkflowTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  async function statuses(key: string) {
    const project = await projectByKey(ctx, key);
    return statusesOutput(project.key, await services.statuses.list(actor, project.id));
  }
  async function labels(key: string) {
    const project = await projectByKey(ctx, key);
    return labelsOutput(project.key, await services.labels.list(actor, project.id));
  }

  server.registerTool(
    'list_labels',
    {
      title: 'List labels',
      description:
        'Lists a project’s labels with their colors. Use these names for labels in create_issue, update_issue, and search_issues.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) => respond(() => labels(args.project)),
  );

  server.registerTool(
    'list_statuses',
    {
      title: 'List statuses',
      description:
        'Lists a project’s workflow statuses in board order, each with its category: triage, backlog, unstarted, started, review, completed, or canceled. Completed and canceled statuses close an issue. Use these names for status in other tools.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) => respond(() => statuses(args.project)),
  );

  if (!canWrite(ctx)) return;

  server.registerTool(
    'create_label',
    {
      title: 'Create label',
      description:
        'Adds a label to a project. Needs the maintainer role. Returns the project’s labels.',
      inputSchema: {
        project: projectKey,
        name: labelName,
        color: color.optional(),
        description: labelDescription.optional(),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        await services.labels.create(actor, project.id, {
          name: args.name,
          color: args.color,
          description: args.description,
        });
        return labels(project.key);
      }),
  );

  server.registerTool(
    'update_label',
    {
      title: 'Update label',
      description:
        'Renames a label or changes its color or description; issues keep it. Needs the maintainer role. Returns the project’s labels.',
      inputSchema: {
        project: projectKey,
        label: labelName,
        name: labelName.optional().describe('The new name.'),
        color: color.optional(),
        description: labelDescription.optional(),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const label = await labelByName(ctx, project, args.label);
        await services.labels.update(actor, project.id, label.id, {
          name: args.name,
          color: args.color,
          description: args.description,
        });
        return labels(project.key);
      }),
  );

  server.registerTool(
    'delete_label',
    {
      title: 'Delete label',
      description:
        'Deletes a label and removes it from every issue. Needs the maintainer role. Returns the project’s labels.',
      inputSchema: { project: projectKey, label: labelName },
      annotations: REMOVE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const label = await labelByName(ctx, project, args.label);
        await services.labels.remove(actor, project.id, label.id);
        return labels(project.key);
      }),
  );

  server.registerTool(
    'create_status',
    {
      title: 'Create status',
      description:
        'Adds a workflow status to a project, at the end of its category on the board. Needs the maintainer role. Returns the project’s statuses.',
      inputSchema: {
        project: projectKey,
        name: newName,
        category: StatusCategory.describe(
          'triage, backlog, unstarted, started, review, completed, or canceled.',
        ),
        color: color.optional(),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        await services.statuses.create(actor, project.id, {
          name: args.name,
          category: args.category,
          color: args.color,
        });
        return statuses(project.key);
      }),
  );

  server.registerTool(
    'update_status',
    {
      title: 'Update status',
      description:
        'Renames a status, changes its color, or moves it within its category (position 0 is first). Its category cannot change. Needs the maintainer role. Returns the project’s statuses.',
      inputSchema: {
        project: projectKey,
        status: statusName,
        name: newName.optional().describe('The new name.'),
        color: color.optional(),
        position: z.number().int().min(0).max(1000).optional(),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const status = await statusByName(ctx, project, args.status);
        if (args.name !== undefined || args.color !== undefined) {
          await services.statuses.update(actor, status.id, { name: args.name, color: args.color });
        }
        if (args.position !== undefined) {
          await services.statuses.reorder(actor, status.id, { index: args.position });
        }
        return statuses(project.key);
      }),
  );

  server.registerTool(
    'delete_status',
    {
      title: 'Delete status',
      description:
        'Deletes a status. If issues are in it, move_to names the status they move to. A category’s last required status cannot be deleted. Needs the maintainer role. Returns the project’s statuses.',
      inputSchema: {
        project: projectKey,
        status: statusName,
        move_to: statusName.optional().describe('Where its issues go.'),
      },
      annotations: REMOVE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const status = await statusByName(ctx, project, args.status);
        const replacement = args.move_to ? await statusByName(ctx, project, args.move_to) : null;
        await services.statuses.remove(actor, status.id, {
          replacementId: replacement?.id ?? null,
        });
        return statuses(project.key);
      }),
  );
}

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  IssuePriority,
  IssueType,
  type ProjectId,
  TemplateBody,
  TemplateDescription,
  TemplateName,
  TitlePrefix,
} from '@tail/domain';
import { InvalidInputError, type ProjectView, type TemplateView } from '@tail/server';
import { z } from 'zod';
import { type ToolOutput, templatesOutput } from './format.ts';
import { labelIds, projectByKey, type ToolContext } from './lookup.ts';
import {
  ADD,
  CHANGE,
  canWrite,
  labelName,
  projectKey,
  READ,
  REMOVE,
  respond,
  statusName,
} from './tool-kit.ts';

const templateName = TemplateName.describe('A template name from list_templates.');
const fields = {
  description: TemplateDescription.optional().describe('When to use it, shown when picking one.'),
  title_prefix: TitlePrefix.optional().describe('Like "[Bug] ".'),
  body: TemplateBody.optional().describe('Markdown that new issues start with.'),
  type: IssueType.nullable().optional(),
  priority: IssuePriority.nullable().optional(),
  labels: z.array(labelName).max(50).optional(),
  status: statusName.nullable().optional().describe('null leaves new issues in triage.'),
};
type FieldArgs = z.infer<z.ZodObject<typeof fields>>;

async function templateInput(ctx: ToolContext, project: ProjectView, args: FieldArgs) {
  return {
    description: args.description,
    titlePrefix: args.title_prefix,
    body: args.body,
    type: args.type,
    priority: args.priority,
    status: args.status,
    ...(args.labels !== undefined && { labelIds: await labelIds(ctx, project, args.labels) }),
  };
}

/** A template by name, archived ones included, so an archived one can be restored. */
async function templateByName(ctx: ToolContext, projectId: ProjectId, name: string) {
  const all = await ctx.services.templates.list(ctx.actor, projectId, { archived: true });
  const found = all.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
  if (!found) {
    const names = all.map((t) => t.name).join(', ') || 'none';
    throw new InvalidInputError(`No template "${name}" in this project. Templates: ${names}.`);
  }
  return { found, all };
}

export function registerTemplateTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  async function listOutput(project: ProjectView, archived = false): Promise<ToolOutput> {
    const [templates, labels, statuses] = await Promise.all([
      services.templates.list(actor, project.id, { archived }),
      services.labels.list(actor, project.id),
      services.statuses.list(actor, project.id),
    ]);
    return templatesOutput(project.key, templates, labels, statuses);
  }

  server.registerTool(
    'list_templates',
    {
      title: 'List issue templates',
      description:
        'Lists a project’s issue templates in order: name, description, title prefix, Markdown body, and the type, priority, labels, and status each sets. Pass a name as template to create_issue.',
      inputSchema: {
        project: projectKey,
        archived: z.boolean().default(false).describe('Include archived templates.'),
      },
      annotations: READ,
    },
    (args) => respond(async () => listOutput(await projectByKey(ctx, args.project), args.archived)),
  );

  if (!canWrite(ctx)) return;

  server.registerTool(
    'create_template',
    {
      title: 'Create issue template',
      description:
        'Adds an issue template at the end of a project’s list. Needs the maintainer role. Returns the project’s templates.',
      inputSchema: { project: projectKey, name: templateName, ...fields },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        await services.templates.create(actor, project.id, {
          name: args.name,
          ...(await templateInput(ctx, project, args)),
        });
        return listOutput(project);
      }),
  );

  server.registerTool(
    'update_template',
    {
      title: 'Update issue template',
      description:
        'Changes an issue template; fields you leave out stay. archived hides it from new issues or restores it; position moves it (0 is first). Needs the maintainer role. Returns the project’s templates.',
      inputSchema: {
        project: projectKey,
        template: templateName,
        name: TemplateName.optional().describe('The new name.'),
        ...fields,
        archived: z.boolean().optional(),
        position: z.number().int().min(0).max(200).optional(),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const { found, all } = await templateByName(ctx, project.id, args.template);
        await services.templates.update(actor, found.id, {
          name: args.name,
          archived: args.archived,
          ...(await templateInput(ctx, project, args)),
        });
        if (args.position !== undefined) {
          const ids = all.filter((t) => t.id !== found.id).map((t) => t.id);
          ids.splice(args.position, 0, found.id);
          await services.templates.reorder(actor, project.id, { ids });
        }
        return listOutput(project, true);
      }),
  );

  server.registerTool(
    'delete_template',
    {
      title: 'Delete issue template',
      description:
        'Deletes an issue template; issues made from it keep their fields. Prefer update_template with archived: true to keep it restorable. Needs the maintainer role.',
      inputSchema: { project: projectKey, template: templateName },
      annotations: REMOVE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const { found } = await templateByName(ctx, project.id, args.template);
        await services.templates.remove(actor, found.id);
        return listOutput(project);
      }),
  );

  server.registerTool(
    'list_importable_templates',
    {
      title: 'List importable templates',
      description:
        'Lists the issue templates found in the project’s connected GitHub and GitLab repositories (.github/ISSUE_TEMPLATE and .gitlab/issue_templates), with each path and whether the project already has it. Needs the maintainer role.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const sources = await services.templateImport.sources(actor, project.id);
        const lines = sources.flatMap((s) => [
          `${s.repo}${s.error ? `: ${s.error}` : ''}`,
          ...s.templates.map(
            (t) =>
              `  ${t.path}: ${t.name}${t.exists ? ' (already in the project)' : ''}${t.missingLabels.length > 0 ? ` (labels not in the project: ${t.missingLabels.join(', ')})` : ''}`,
          ),
          ...s.problems.map((p) => `  ${p.path}: unreadable, ${p.message}`),
        ]);
        return {
          text:
            lines.length > 0 ? lines.join('\n') : `${project.key} has no connected repositories.`,
          data: {
            repositories: sources.map((s) => ({
              repo: s.repo,
              provider: s.provider,
              error: s.error,
              problems: s.problems,
              templates: s.templates.map(({ path, name, exists, missingLabels }) => ({
                path,
                name,
                exists,
                missingLabels,
              })),
            })),
          },
        };
      }),
  );

  server.registerTool(
    'import_templates',
    {
      title: 'Import templates',
      description:
        'Copies issue templates from a connected repository into the project. Templates whose name the project has are skipped. Needs the maintainer role. Returns what was imported and skipped.',
      inputSchema: {
        project: projectKey,
        repository: z
          .string()
          .min(1)
          .max(300)
          .describe('A connected repository, like "owner/name".'),
        paths: z
          .array(z.string().min(1).max(512))
          .min(1)
          .max(50)
          .describe('From list_importable_templates.'),
        create_missing_labels: z.boolean().default(false),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const repositories = await services.repositories.listForProject(actor, project.id);
        const repo = repositories.find(
          (r) => r.repo.toLowerCase() === args.repository.toLowerCase(),
        );
        if (!repo) {
          throw new InvalidInputError(
            `${args.repository} is not connected to ${project.key}. Connected: ${repositories.map((r) => r.repo).join(', ') || 'none'}.`,
          );
        }
        const result = await services.templateImport.import(actor, project.id, {
          integrationId: repo.id,
          paths: args.paths,
          createMissingLabels: args.create_missing_labels,
        });
        const imported = result.imported.map((t: TemplateView) => t.name);
        const lines = [
          `Imported: ${imported.join(', ') || 'none'}`,
          ...result.skipped.map((s) => `Skipped ${s.path}: ${s.reason}`),
          ...(result.createdLabels.length > 0
            ? [`Created labels: ${result.createdLabels.join(', ')}`]
            : []),
          ...(result.droppedLabels.length > 0
            ? [`Left off labels: ${result.droppedLabels.join(', ')}`]
            : []),
        ];
        return {
          text: lines.join('\n'),
          data: {
            imported,
            skipped: result.skipped,
            createdLabels: result.createdLabels,
            droppedLabels: result.droppedLabels,
          },
        };
      }),
  );
}

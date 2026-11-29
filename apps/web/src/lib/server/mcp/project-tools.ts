import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ProjectView } from '@tail/server';
import { z } from 'zod';
import { projectsOutput, type ToolOutput } from './format.ts';
import { projectByKey, type ToolContext } from './lookup.ts';
import { ADD, CHANGE, canWrite, projectKey, READ, respond } from './tool-kit.ts';

const name = z.string().min(1).max(100);
const description = z.string().max(2000);

async function projectOutput(ctx: ToolContext, project: ProjectView): Promise<ToolOutput> {
  const { services, actor } = ctx;
  const [repositories, cycles, watching] = await Promise.all([
    services.repositories.listForProject(actor, project.id),
    services.cycles.settings(actor, project.id),
    services.alertSettings.projectWatching(actor, project.id),
  ]);
  const repoText = repositories
    .map((r) => `${r.repo} (${r.provider}${r.selectedByDefault ? ', default' : ''})`)
    .join(', ');
  const text = [
    `${project.key}: ${project.name} (your role: ${project.role ?? 'none'})`,
    project.description || '(no description)',
    `Repositories: ${repoText || 'none connected'}`,
    `Cycles: ${cycles.enabled ? `on, ${cycles.lengthWeeks} weeks` : 'off'} · Watching: ${watching ? 'yes' : 'no'}`,
  ].join('\n');
  return {
    text,
    data: {
      key: project.key,
      name: project.name,
      description: project.description,
      role: project.role,
      repositories: repositories.map(({ repo, provider, selectedByDefault }) => ({
        repo,
        provider,
        selectedByDefault,
      })),
      cyclesEnabled: cycles.enabled,
      watching,
    },
  };
}

export function registerProjectTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description:
        'Lists the projects you can see, with each key (used by every other tool), name, description, and your role: viewer, reporter, member, maintainer, or owner.',
      annotations: READ,
    },
    () => respond(async () => projectsOutput(await services.projects.list(actor))),
  );

  server.registerTool(
    'get_project',
    {
      title: 'Get project',
      description:
        'Reads one project: name, description, your role, its connected GitHub and GitLab repositories (owner/name, and which new issues open in by default), whether cycles are on, and whether you watch it.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) => respond(async () => projectOutput(ctx, await projectByKey(ctx, args.project))),
  );

  server.registerTool(
    'list_members',
    {
      title: 'List members',
      description:
        'Lists a project’s members with name, email, and role. Use a name or email as assignee, or @email in a comment to mention someone.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const members = await services.memberships.list(actor, project.id);
        return {
          text: `${project.key} members:\n${members.map((m) => `${m.name} <${m.email}> ${m.role}`).join('\n')}`,
          data: { members: members.map(({ name, email, role }) => ({ name, email, role })) },
        };
      }),
  );

  if (!canWrite(ctx)) return;

  server.registerTool(
    'create_project',
    {
      title: 'Create project',
      description:
        'Creates a project with you as its owner and the default statuses. key is 2 to 10 letters, like OPS, and starts every issue key. Returns the project.',
      inputSchema: {
        key: z.string().min(2).max(10).describe('2 to 10 letters, like OPS.'),
        name,
        description: description.optional(),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await services.projects.create(actor, args);
        const { text, data } = await projectOutput(ctx, project);
        return { text: `Created ${project.key}.\n\n${text}`, data };
      }),
  );

  server.registerTool(
    'update_project',
    {
      title: 'Update project',
      description: 'Renames a project or changes its description. Needs the owner role.',
      inputSchema: {
        project: projectKey,
        name: name.optional(),
        description: description.optional(),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const current = await projectByKey(ctx, args.project);
        const project = await services.projects.update(actor, current.id, {
          name: args.name,
          description: args.description,
        });
        return projectOutput(ctx, project);
      }),
  );

  server.registerTool(
    'watch_project',
    {
      title: 'Watch a project',
      description:
        'Turns watching a project on or off. While on, and your email alert level is "all", you get email about every new issue and change in it.',
      inputSchema: { project: projectKey, watching: z.boolean() },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        await services.alertSettings.setProject(actor, project.id, { watching: args.watching });
        return {
          text: `${args.watching ? 'Watching' : 'Stopped watching'} ${project.key}.`,
          data: { project: project.key, watching: args.watching },
        };
      }),
  );
}

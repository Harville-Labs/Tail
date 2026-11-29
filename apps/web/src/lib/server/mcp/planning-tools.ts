import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  type CycleSettings,
  CycleSettingsFields,
  DueDate,
  MilestoneDescription,
  MilestoneState,
  WEEKDAY_LABELS,
} from '@tail/domain';
import type { MilestoneView } from '@tail/server';
import { z } from 'zod';
import { cyclesOutput, milestonesOutput, type ToolOutput } from './format.ts';
import { projectByKey, type ToolContext } from './lookup.ts';
import {
  ADD,
  CHANGE,
  canWrite,
  cycleRef,
  milestoneRef,
  projectKey,
  READ,
  REMOVE,
  respond,
} from './tool-kit.ts';

function settingsOutput(projectKey: string, s: CycleSettings): ToolOutput {
  const text = s.enabled
    ? `${projectKey} cycles are on: ${s.lengthWeeks === 1 ? '1 week' : `${s.lengthWeeks} weeks`} starting ${WEEKDAY_LABELS[s.startWeekday as keyof typeof WEEKDAY_LABELS]}, ${s.upcoming} planned ahead, ${s.cooldownDays} cooldown days.`
    : `${projectKey} cycles are off.`;
  return { text, data: { ...s } };
}

function milestoneOutput(verb: string, m: MilestoneView): ToolOutput {
  return {
    text: `${verb} the milestone ${m.title} (${m.state}, due ${m.dueDate ?? 'none'}).`,
    data: { title: m.title, description: m.description, dueDate: m.dueDate, state: m.state },
  };
}

/** Milestones and cycles. */
export function registerPlanningTools(server: McpServer, ctx: ToolContext): void {
  const { services, actor } = ctx;

  server.registerTool(
    'list_milestones',
    {
      title: 'List milestones',
      description:
        'Lists a project’s milestones, open first then by due date, each with its title, due date, state, and how many of its issues and points are closed. Use the titles for milestone in other tools.',
      inputSchema: { project: projectKey, state: MilestoneState.optional() },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const milestones = await services.milestones.list(actor, project.id, { state: args.state });
        return milestonesOutput(project.key, milestones);
      }),
  );

  server.registerTool(
    'list_cycles',
    {
      title: 'List cycles',
      description:
        'Lists a project’s cycles, oldest first: number, name, dates, whether past, current, or upcoming, days left, issues and points closed, and what an ended cycle carried over. Use a number or "current" for cycle in other tools.',
      inputSchema: {
        project: projectKey,
        state: z.enum(['past', 'current', 'upcoming']).optional(),
      },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const cycles = await services.cycles.list(actor, project.id, { state: args.state });
        return cyclesOutput(project.key, cycles);
      }),
  );

  server.registerTool(
    'get_cycle_settings',
    {
      title: 'Get cycle settings',
      description:
        'Reads whether a project uses cycles and, if so, their length in weeks, start weekday, how many are planned ahead, and cooldown days between them.',
      inputSchema: { project: projectKey },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        return settingsOutput(project.key, await services.cycles.settings(actor, project.id));
      }),
  );

  if (!canWrite(ctx)) return;

  server.registerTool(
    'create_milestone',
    {
      title: 'Create milestone',
      description:
        'Adds a milestone to a project. Needs the maintainer role. Returns the milestone.',
      inputSchema: {
        project: projectKey,
        title: milestoneRef.describe('A unique title, like v1.2.'),
        description: MilestoneDescription.optional(),
        due_date: DueDate.optional().describe('A date like 2026-12-01.'),
      },
      annotations: ADD,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const milestone = await services.milestones.create(actor, project.id, {
          title: args.title,
          description: args.description,
          dueDate: args.due_date ?? null,
        });
        return milestoneOutput('Created', milestone);
      }),
  );

  server.registerTool(
    'update_milestone',
    {
      title: 'Update milestone',
      description:
        'Renames a milestone, changes its description or due date, or closes or reopens it with state. Needs the maintainer role. Returns the milestone.',
      inputSchema: {
        project: projectKey,
        milestone: milestoneRef,
        title: milestoneRef.optional().describe('The new title.'),
        description: MilestoneDescription.optional(),
        due_date: DueDate.nullable()
          .optional()
          .describe('A date like 2026-12-01; null removes it.'),
        state: MilestoneState.optional().describe('open or closed.'),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const current = await services.milestones.find(actor, project.id, args.milestone);
        const milestone = await services.milestones.update(actor, current.id, {
          title: args.title,
          description: args.description,
          dueDate: args.due_date,
          state: args.state,
        });
        return milestoneOutput('Updated', milestone);
      }),
  );

  server.registerTool(
    'delete_milestone',
    {
      title: 'Delete milestone',
      description:
        'Deletes a milestone; its issues keep everything else and lose the milestone. Needs the maintainer role.',
      inputSchema: { project: projectKey, milestone: milestoneRef },
      annotations: REMOVE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const milestone = await services.milestones.find(actor, project.id, args.milestone);
        await services.milestones.remove(actor, milestone.id);
        return {
          text: `Deleted the milestone ${milestone.title}.`,
          data: { deleted: milestone.title },
        };
      }),
  );

  server.registerTool(
    'update_cycle_settings',
    {
      title: 'Update cycle settings',
      description:
        'Turns cycles on or off for a project or changes them; fields you leave out stay as they are. Turning them on creates the current and upcoming cycles at once. Needs the maintainer role. Returns the settings.',
      inputSchema: {
        project: projectKey,
        enabled: CycleSettingsFields.shape.enabled.optional(),
        length_weeks: CycleSettingsFields.shape.lengthWeeks.optional().describe('1 to 4.'),
        start_weekday: CycleSettingsFields.shape.startWeekday
          .optional()
          .describe('1 for Monday through 7 for Sunday.'),
        upcoming: CycleSettingsFields.shape.upcoming
          .optional()
          .describe('How many cycles to plan ahead, 1 to 6.'),
        cooldown_days: CycleSettingsFields.shape.cooldownDays
          .optional()
          .describe('Days between cycles, 0 to 14.'),
      },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const changes = {
          enabled: args.enabled,
          lengthWeeks: args.length_weeks,
          startWeekday: args.start_weekday,
          upcoming: args.upcoming,
          cooldownDays: args.cooldown_days,
        };
        const settings = await services.cycles.updateSettings(
          actor,
          project.id,
          Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
        );
        return settingsOutput(project.key, settings);
      }),
  );

  server.registerTool(
    'update_cycle',
    {
      title: 'Rename cycle',
      description:
        'Names a cycle, like "Launch week"; an empty name clears it. Needs the maintainer role. Returns the project’s cycles.',
      inputSchema: { project: projectKey, cycle: cycleRef, name: z.string().max(80) },
      annotations: CHANGE,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const cycle = await services.cycles.find(actor, project.id, args.cycle);
        await services.cycles.update(actor, cycle.id, { name: args.name });
        return cyclesOutput(project.key, await services.cycles.list(actor, project.id));
      }),
  );
}

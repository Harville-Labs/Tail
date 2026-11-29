import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DueDate, IssueType, REPORT_NAMES, ReportUnit } from '@tail/domain';
import { z } from 'zod';
import { reportTables, toText } from '#lib/report-table.ts';
import { assigneeId, projectByKey, type ToolContext } from './lookup.ts';
import {
  assignee,
  cycleRef,
  labelName,
  milestoneRef,
  projectKey,
  READ,
  respond,
} from './tool-kit.ts';

export function registerReportTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'get_report',
    {
      title: 'Get report',
      description:
        'Reads a project report: its numbers, a summary, and chart rows. burndown: a cycle’s remaining scope per day. milestone: a milestone’s scope and closed work. throughput: issues completed per week. cycle-time: median and 85th percentile cycle and lead time in days. flow: issues per status category per day. intake: feedback per week and triage wait. Ranges default to 12 weeks.',
      inputSchema: {
        project: projectKey,
        report: z.enum(REPORT_NAMES),
        from: DueDate.optional().describe('First day, like 2026-09-07 (UTC).'),
        to: DueDate.optional().describe('Last day; defaults to today (UTC).'),
        label: labelName.optional().describe('Only issues with this label.'),
        type: IssueType.optional(),
        assignee: assignee.optional(),
        cycle: cycleRef
          .optional()
          .describe('burndown: "current" or a cycle number from list_cycles; defaults to current.'),
        milestone: milestoneRef
          .optional()
          .describe('milestone: a title; defaults to the open milestone due soonest.'),
        unit: ReportUnit.optional().describe('burndown and milestone: issues or points.'),
      },
      annotations: READ,
    },
    (args) =>
      respond(async () => {
        const project = await projectByKey(ctx, args.project);
        const assignee =
          args.assignee === undefined ? undefined : await assigneeId(ctx, project, args.assignee);
        const report = await ctx.services.reports.get(ctx.actor, project.id, args.report, {
          from: args.from,
          to: args.to,
          label: args.label,
          type: args.type,
          assignee: assignee === null ? 'none' : assignee,
          cycle: args.cycle,
          milestone: args.milestone,
          unit: args.unit,
        });
        const tables = reportTables(report).map(toText);
        return {
          text: [`${report.title} for ${report.project}`, report.summary, ...tables].join('\n\n'),
          data: report,
        };
      }),
  );
}

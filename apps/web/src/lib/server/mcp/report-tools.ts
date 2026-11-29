import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { DueDate, IssueType, REPORT_NAMES, ReportUnit } from '@tail/domain';
import { z } from 'zod';
import { reportTables, toText } from '#lib/report-table.ts';
import type { ToolOutput } from './format.ts';
import { assigneeId, projectByKey, type ToolContext } from './lookup.ts';

type Respond = (work: () => Promise<ToolOutput>) => Promise<CallToolResult>;

export function registerReportTools(
  server: McpServer,
  ctx: ToolContext,
  respond: Respond,
  annotations: { read: ToolAnnotations },
): void {
  server.registerTool(
    'get_report',
    {
      title: 'Get report',
      description:
        'Reads one of a project’s reports and returns its numbers with a one-paragraph summary. burndown: a cycle’s remaining scope per day against an ideal line, and how it ended (use it for "how did the last cycle go?", with cycle set to that cycle’s number from list_cycles). milestone: a milestone’s scope and closed work per day. throughput: issues completed per week by type. cycle-time: median and 85th percentile of cycle time (first started to completed) and lead time (created to completed), in days. flow: issues per status category per day. intake: feedback received per week, median wait in triage, and how many wait now. Ranges default to the last 12 weeks.',
      inputSchema: {
        project: z.string().min(2).max(10).describe('Project key, like TAIL.'),
        report: z.enum(REPORT_NAMES),
        from: DueDate.optional().describe('First day, like 2026-09-07 (UTC).'),
        to: DueDate.optional().describe('Last day; defaults to today (UTC).'),
        label: z.string().min(1).max(50).optional().describe('Only issues with this label.'),
        type: IssueType.optional(),
        assignee: z
          .string()
          .min(1)
          .max(254)
          .optional()
          .describe('"me", "none", or the email of a project member.'),
        cycle: z
          .union([z.string().min(1).max(64), z.number().int().positive()])
          .optional()
          .describe('burndown: "current" or a cycle number; defaults to the running cycle.'),
        milestone: z
          .string()
          .min(1)
          .max(255)
          .optional()
          .describe('milestone: a title; defaults to the open milestone due soonest.'),
        unit: ReportUnit.optional().describe('burndown and milestone: issues or points.'),
      },
      annotations: annotations.read,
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

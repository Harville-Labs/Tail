import {
  CycleRefInput,
  DueDate,
  ISSUE_TYPES,
  IssueType,
  MILESTONE_STATES,
  REPORT_NAMES,
  ReportUnit,
  STATUS_CATEGORIES,
  UserId,
} from '@tail/domain';
import { CYCLE_STATES } from '@tail/server';
import { z } from 'zod';
import 'zod-openapi';
import { KeyParam } from './schemas.ts';

const Day = DueDate.meta({ description: 'A calendar date in UTC.', example: '2026-11-02' });
const Week = DueDate.meta({ description: 'The Monday that starts a UTC week.' });
const Count = z.number().int();
const Amount = z.number().nullable();
const Days = z.number().nullable().meta({ description: 'Days, to two decimals.' });

export const ReportParam = KeyParam.extend({
  report: z.enum(REPORT_NAMES).meta({ description: 'Which report.' }),
});

export const ReportQuery = z.object({
  from: Day.optional().meta({
    description: 'First day of the range. Defaults to the Monday 11 weeks before `to`’s week.',
  }),
  to: Day.optional().meta({ description: 'Last day of the range. Defaults to today (UTC).' }),
  label: z.string().optional().meta({ description: 'Only issues with this label, by name.' }),
  type: IssueType.optional().meta({ description: 'Only issues of this type.' }),
  assignee: z
    .union([z.literal('none'), UserId])
    .optional()
    .meta({ description: 'A user id, or `none` for unassigned issues.' }),
  cycle: CycleRefInput.optional().meta({
    description:
      'Burndown only: `current`, a cycle number, or a cycle id. Defaults to the running cycle, or the latest one that started.',
  }),
  milestone: z.string().optional().meta({
    description:
      'Milestone only: an id or title. Defaults to the open milestone due soonest, then the rest.',
  }),
  unit: ReportUnit.optional().meta({
    description: 'Burndown and milestone only: count `issues` (the default) or estimate `points`.',
  }),
});

const Range = z.object({ from: Day, to: Day });
const Common = {
  project: z.string().meta({ example: 'TAIL' }),
  title: z.string().meta({ example: 'Throughput' }),
  filters: z.object({
    label: z.string().nullable(),
    type: IssueType.nullable(),
    assignee: z.string().nullable(),
  }),
  units: z.record(z.string(), z.enum(['issues', 'points', 'days'])).meta({
    description: 'The unit of each numeric series field, by field name.',
  }),
  summary: z.string().meta({ description: 'One plain paragraph describing the numbers.' }),
};

export const BurndownReport = z
  .object({
    report: z.literal('burndown'),
    ...Common,
    unit: ReportUnit,
    pointsAvailable: z.boolean(),
    cycle: z.object({
      number: Count,
      name: z.string(),
      startDate: Day,
      endDate: Day,
      state: z.enum(CYCLE_STATES),
      daysLeft: Count,
    }),
    stats: z.record(z.string(), z.object({ issues: Count, points: Count.nullable() })).nullable(),
    medianCycleTimeDays: Days,
    days: z.array(
      z.object({
        date: Day,
        scope: Amount,
        completed: Amount,
        remaining: Amount,
        ideal: Amount.meta({ description: 'Even pace from the starting scope to zero.' }),
      }),
    ),
  })
  .meta({
    id: 'BurndownReport',
    description: 'From the cycle’s daily counts. Days the daily job did not record are null.',
  });

export const MilestoneReport = z
  .object({
    report: z.literal('milestone'),
    ...Common,
    unit: ReportUnit,
    pointsAvailable: z.boolean(),
    milestone: z.object({
      id: z.string(),
      title: z.string(),
      dueDate: Day.nullable(),
      state: z.enum(MILESTONE_STATES),
      createdOn: Day,
    }),
    days: z.array(z.object({ date: Day, scope: Amount, done: Amount })),
  })
  .meta({
    id: 'MilestoneReport',
    description:
      'Scope and closed work at the end of each day from the milestone’s creation to today or its due date, whichever is later. Days after today are null.',
  });

export const ThroughputReport = z
  .object({
    report: z.literal('throughput'),
    ...Common,
    range: Range,
    weeks: z.array(
      z.object({
        week: Week,
        total: Count,
        ...Object.fromEntries(ISSUE_TYPES.map((type) => [type, Count])),
      }),
    ),
  })
  .meta({ id: 'ThroughputReport', description: 'Issues completed each week, by type.' });

const Duration = z.object({
  count: Count,
  median: Days,
  p85: Days,
  histogram: z.array(
    z.object({ bucket: z.string(), min: z.number(), max: z.number().nullable(), count: Count }),
  ),
  weeks: z.array(z.object({ week: Week, count: Count, median: Days, p85: Days })),
});

export const CycleTimeReport = z
  .object({
    report: z.literal('cycle-time'),
    ...Common,
    range: Range,
    lead: Duration.meta({ description: 'Created to completed.' }),
    cycle: Duration.meta({ description: 'First started (or review) to completed.' }),
  })
  .meta({ id: 'CycleTimeReport' });

export const FlowReport = z
  .object({
    report: z.literal('flow'),
    ...Common,
    range: Range,
    days: z.array(
      z.object({
        date: Day,
        ...Object.fromEntries(STATUS_CATEGORIES.map((category) => [category, Count])),
      }),
    ),
  })
  .meta({
    id: 'FlowReport',
    description: 'Issues in each status category at the end of each day.',
  });

export const IntakeReport = z
  .object({
    report: z.literal('intake'),
    ...Common,
    range: Range,
    weeks: z.array(z.object({ week: Week, received: Count, triaged: Count, medianWaitDays: Days })),
    waitingNow: Count,
    medianWaitDays: Days,
  })
  .meta({
    id: 'IntakeReport',
    description:
      'Feedback received through intake forms each week, and how long issues waited in triage.',
  });

export const Report = z
  .discriminatedUnion('report', [
    BurndownReport,
    MilestoneReport,
    ThroughputReport,
    CycleTimeReport,
    FlowReport,
    IntakeReport,
  ])
  .meta({ id: 'Report' });

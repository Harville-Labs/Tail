import { CycleId, CycleRefInput, DueDate, ProjectId, STATUS_CATEGORIES } from '@tail/domain';
import { CYCLE_STATES, UpdateCycleInput, UpdateCycleSettingsInput } from '@tail/server';
import { z } from 'zod';
import 'zod-openapi';

const Day = DueDate.meta({ description: 'A calendar date in UTC.', example: '2026-12-07' });

export const CycleRef = z
  .object({
    id: CycleId,
    number: z.number().int().meta({ example: 12 }),
    name: z.string().meta({ description: 'Empty when the cycle has no name.' }),
    startDate: Day,
    endDate: Day.meta({ description: 'The cycle’s last day, inclusive.' }),
  })
  .meta({ id: 'CycleRef' });

const Tally = z
  .object({
    issues: z.number().int(),
    points: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Estimate total; null when no issue has an estimate.' }),
  })
  .meta({ id: 'CycleTally' });

export const Cycle = CycleRef.extend({
  projectId: ProjectId,
  state: z.enum(CYCLE_STATES).meta({
    description:
      '`current` contains today’s UTC date; `past` has ended, `upcoming` has not started.',
  }),
  daysLeft: z.number().int().meta({ description: 'Days left, counting today; 0 once ended.' }),
  progress: z.object({
    total: z.number().int(),
    closed: z.number().int(),
    points: z.object({ total: z.number().int(), closed: z.number().int() }).nullable(),
    byCategory: z.partialRecord(z.enum(STATUS_CATEGORIES), Tally).meta({
      description: 'Issues and points in each status category that has any.',
    }),
  }),
  stats: z
    .object({
      scopeAtStart: Tally,
      added: Tally,
      completed: Tally,
      carriedOver: Tally,
    })
    .nullable()
    .meta({
      description:
        'Kept when the cycle ends: the issues it started with, those added later, those completed, and the open ones carried into the next cycle.',
    }),
  closedAt: z.iso.datetime().nullable().meta({ description: 'When it ended and rolled over.' }),
  days: z.array(z.object({ date: Day, scope: Tally, completed: Tally })).meta({
    description:
      'Scope and completed counts per day, oldest first, for burndown and burnup charts. The daily job adds one for each day it runs in the cycle, and the last day holds the final counts.',
  }),
}).meta({ id: 'Cycle' });

export const CycleList = z.object({
  cycles: z.array(Cycle).meta({ description: 'Oldest first, by number.' }),
});

export const CycleSettings = z
  .object({
    enabled: z.boolean(),
    lengthWeeks: z.number().int().meta({ description: '1 to 4.' }),
    startWeekday: z.number().int().meta({ description: '1 (Monday) to 7 (Sunday).' }),
    upcoming: z.number().int().meta({ description: 'Cycles kept created ahead, 1 to 6.' }),
    cooldownDays: z.number().int().meta({ description: 'Days between cycles, 0 to 14.' }),
  })
  .meta({ id: 'CycleSettings' });

export const UpdateCycleSettingsBody = UpdateCycleSettingsInput.meta({
  id: 'UpdateCycleSettings',
  description: 'Send only the fields to change.',
});
export const UpdateCycleBody = UpdateCycleInput.meta({ id: 'UpdateCycle' });

export const CycleIdParam = z.object({ id: CycleId });
export const ListCyclesQuery = z.object({
  state: z.enum(CYCLE_STATES).optional().meta({ description: 'Only cycles in this state.' }),
});

export const CycleField = CycleRefInput.nullable().optional().meta({
  description: '`current`, a cycle number, or a cycle id; null takes the issue out of its cycle.',
  example: 'current',
});

export const CycleQuery = z
  .union([z.literal('none'), CycleRefInput])
  .optional()
  .transform((value) => (value === 'none' ? null : value))
  .meta({
    description:
      '`current` for the cycle running today, a cycle number, a cycle id, or `none` for issues in no cycle.',
  });

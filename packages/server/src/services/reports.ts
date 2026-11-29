import {
  type Actor,
  addDays,
  burndownDays,
  type CycleRefInput,
  cumulativeFlow,
  currentCycle,
  cycleHasPoints,
  cycleState,
  type DateRange,
  dayOf,
  daysLeft,
  dayTally,
  durations,
  EMPTY_FILTERS,
  historyOf,
  type IssueHistory,
  type IssueType,
  intake,
  MAX_RANGE_DAYS,
  milestoneDays,
  type ProjectId,
  REPORT_TITLES,
  type ReportData,
  type ReportName,
  ReportParams,
  reportSummary,
  reportUnits,
  resolveRange,
  type StatusCategory,
  throughput,
  toListInput,
  type Unit,
  type UserId,
} from '@tail/domain';
import { and, asc, eq, inArray, lte, or, type SQL, sql } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { issueEvents, issues, projectStatuses } from '../db/schema/index.ts';
import { authorize, instanceToday, type ServiceContext } from './context.ts';
import { categoriesOf } from './cycle-advance.ts';
import { type CycleRow, daysByCycle, loadCycleSettings, loadCycles } from './cycles.ts';
import { InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { listConditions } from './issue-filters.ts';
import { findMilestone, loadMilestones } from './milestones.ts';

export const ReportInput = ReportParams;

/** The filters a report applied, as the caller gave them. */
export type ReportFilters = {
  label: string | null;
  type: IssueType | null;
  assignee: 'none' | UserId | null;
};

/** A report's numbers, with its title, the unit of each series field, and a plain summary. */
export type Report<K extends ReportName = ReportName> = Extract<ReportData, { report: K }> & {
  project: string;
  title: string;
  filters: ReportFilters;
  units: Record<string, Unit>;
  summary: string;
};

/**
 * Loads each matching issue's history: its current fields and every `issue.updated` event that
 * changed its status, milestone, or estimate.
 */
async function loadHistories(db: Executor, where: SQL | undefined): Promise<IssueHistory[]> {
  const rows = await db
    .select({
      id: issues.id,
      type: issues.type,
      source: issues.source,
      createdAt: issues.createdAt,
      category: projectStatuses.category,
      milestoneId: issues.milestoneId,
      estimate: issues.estimate,
    })
    .from(issues)
    .innerJoin(projectStatuses, eq(projectStatuses.id, issues.statusId))
    .where(where);
  if (rows.length === 0) return [];
  const events = await db
    .select({
      issueId: issueEvents.issueId,
      at: issueEvents.createdAt,
      changes: sql<unknown>`${issueEvents.payload} -> 'changes'`,
    })
    .from(issueEvents)
    .where(
      and(
        eq(issueEvents.kind, 'issue.updated'),
        sql`${issueEvents.payload} -> 'changes' ?| array['status', 'milestone', 'estimate']`,
        inArray(issueEvents.issueId, db.select({ id: issues.id }).from(issues).where(where)),
      ),
    )
    .orderBy(asc(issueEvents.createdAt), asc(issueEvents.id));
  const byIssue = Map.groupBy(events, (event) => event.issueId);
  return rows.map((row) =>
    historyOf({
      ...row,
      category: row.category as StatusCategory,
      events: byIssue.get(row.id) ?? [],
    }),
  );
}

const NO_FILTERS: ReportFilters = { label: null, type: null, assignee: null };

function filtersOf(params: ReportParams): ReportFilters {
  return {
    label: params.label ?? null,
    type: params.type ?? null,
    assignee: params.assignee ?? null,
  };
}

/** The filters as list conditions, mapped the way the issue list maps its own filters. */
function filterConditions(db: Executor, projectId: ProjectId, filters: ReportFilters): SQL[] {
  const input = toListInput({
    ...EMPTY_FILTERS,
    state: 'all',
    type: filters.type ? [filters.type] : [],
    label: filters.label,
    assignee: filters.assignee,
  });
  return listConditions(db, projectId, input).filter((c): c is SQL => c !== undefined);
}

/** The cycle a burndown shows: the one named, else the current one, else the latest started. */
function pickCycle(rows: readonly CycleRow[], ref: CycleRefInput | undefined, today: string) {
  if (ref === undefined) {
    return currentCycle(rows, today) ?? rows.filter((c) => c.startDate <= today).at(-1);
  }
  if (ref === 'current') return currentCycle(rows, today);
  if (typeof ref === 'number') return rows.find((c) => c.number === ref);
  return rows.find((c) => c.id === ref);
}

export function reportService(ctx: ServiceContext) {
  const { db } = ctx;

  async function burndown(projectId: ProjectId, params: ReportParams, today: string) {
    if (params.label || params.type || params.assignee) {
      throw new InvalidInputError(
        'Burndown comes from the cycle’s daily counts, which can’t be filtered by label, type, or assignee. Remove the filters, or use the flow or throughput report.',
      );
    }
    const rows = await loadCycles(db, projectId);
    if (rows.length === 0) {
      const { enabled } = await loadCycleSettings(db, projectId);
      throw new InvalidInputError(
        enabled
          ? 'This project has no cycles yet. The daily job creates them.'
          : 'Cycles are off in this project. A maintainer can turn them on in Settings → Cycles.',
      );
    }
    const cycle = pickCycle(rows, params.cycle, today);
    if (!cycle) {
      throw new NotFoundError(
        params.cycle === undefined
          ? 'No cycle has started yet.'
          : params.cycle === 'current'
            ? 'No cycle is running today.'
            : `No cycle ${params.cycle} in this project.`,
      );
    }
    const saved = (await daysByCycle(db, [cycle.id])).get(cycle.id) ?? [];
    const running = !cycle.closedAt && cycle.startDate <= today && today <= cycle.endDate;
    const recorded = running
      ? [
          ...saved.filter((day) => day.date !== today),
          { date: today, ...dayTally(await categoriesOf(db, cycle.id)) },
        ]
      : saved;
    const unit = params.unit ?? 'issues';
    const members = await loadHistories(db, eq(issues.cycleId, cycle.id));
    const until = cycle.endDate < today ? cycle.endDate : today;
    const cycleTime =
      cycle.startDate <= until
        ? durations(members, { from: cycle.startDate, to: until }).cycle.median
        : null;
    return {
      report: 'burndown' as const,
      unit,
      pointsAvailable: cycleHasPoints(recorded),
      cycle: {
        number: cycle.number,
        name: cycle.name,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
        state: cycle.closedAt ? ('past' as const) : cycleState(cycle, today),
        daysLeft: daysLeft(cycle, today),
      },
      stats: cycle.stats,
      medianCycleTimeDays: cycleTime,
      days: burndownDays(cycle, recorded, unit),
    };
  }

  async function milestone(
    projectId: ProjectId,
    params: ReportParams,
    filters: SQL[],
    today: string,
  ) {
    const rows = await loadMilestones(db, projectId);
    if (rows.length === 0) {
      throw new InvalidInputError(
        'This project has no milestones. Create one on the Milestones page to see its progress.',
      );
    }
    const found = params.milestone ? findMilestone(rows, params.milestone) : rows[0];
    if (!found) throw new NotFoundError('Milestone not found.');
    const touched = sql`exists (select 1 from ${issueEvents} where ${issueEvents.issueId} = ${issues.id} and ${issueEvents.kind} = 'issue.updated' and (${issueEvents.payload} #>> '{changes,milestone,from,id}' = ${found.id} or ${issueEvents.payload} #>> '{changes,milestone,to,id}' = ${found.id}))`;
    const histories = await loadHistories(
      db,
      and(...filters, or(eq(issues.milestoneId, found.id), touched)),
    );
    const createdOn = dayOf(found.createdAt.getTime());
    const end = found.dueDate && found.dueDate > today ? found.dueDate : today;
    const earliest = addDays(end, -(MAX_RANGE_DAYS - 1));
    const unit = params.unit ?? 'issues';
    const range = { from: [createdOn, earliest].sort()[1] ?? createdOn, to: end };
    const points = milestoneDays(histories, found.id, range, today, 'points');
    return {
      report: 'milestone' as const,
      unit,
      pointsAvailable: points.some((d) => d.scope !== null),
      milestone: {
        id: found.id,
        title: found.title,
        dueDate: found.dueDate,
        state: found.state,
        createdOn,
      },
      days: unit === 'points' ? points : milestoneDays(histories, found.id, range, today, unit),
    };
  }

  async function overRange(
    name: Exclude<ReportName, 'burndown' | 'milestone'>,
    params: ReportParams,
    filters: SQL[],
    today: string,
  ): Promise<ReportData> {
    const range = resolveRange(params, today);
    if ('problem' in range) throw new InvalidInputError(range.problem);
    const created = lte(issues.createdAt, new Date(`${addDays(range.to, 1)}T00:00:00Z`));
    const histories = await loadHistories(db, and(...filters, created));
    const r: DateRange = range;
    switch (name) {
      case 'throughput':
        return { report: name, range: r, weeks: throughput(histories, r) };
      case 'cycle-time':
        return { report: name, range: r, ...durations(histories, r) };
      case 'flow':
        return { report: name, range: r, days: cumulativeFlow(histories, r) };
      case 'intake': {
        const now = (ctx.now?.() ?? new Date()).getTime();
        return { report: name, range: r, ...intake(histories, r, now) };
      }
    }
  }

  return {
    /** One report for a project, computed from its issues' history as of now. */
    async get<K extends ReportName>(
      actor: Actor,
      projectId: ProjectId,
      name: K,
      input: unknown = {},
    ): Promise<Report<K>> {
      const { project } = await authorize(db, actor, projectId, 'issue.read');
      const params = parseInput(ReportInput, input);
      const today = instanceToday(ctx);
      const filters = name === 'burndown' ? NO_FILTERS : filtersOf(params);
      const conditions = filterConditions(db, projectId, filters);
      const data: ReportData =
        name === 'burndown'
          ? await burndown(projectId, params, today)
          : name === 'milestone'
            ? await milestone(projectId, params, conditions, today)
            : await overRange(name, params, conditions, today);
      const report: Report = {
        ...data,
        project: project.key,
        title: REPORT_TITLES[name],
        filters,
        units: reportUnits(data),
        summary: reportSummary(data),
      };
      return report as Report<K>;
    },
  };
}

export type ReportService = ReturnType<typeof reportService>;

import {
  type Actor,
  type CycleDay,
  type CycleId,
  CycleId as CycleIdSchema,
  CycleName,
  type CycleRefInput,
  type CycleSettings,
  CycleSettingsFields,
  type CycleState,
  type CycleStats,
  currentCycle,
  cycleLabel,
  cycleState,
  DEFAULT_CYCLE_SETTINGS,
  daysLeft,
  type Progress,
  type ProjectId,
  progressOf,
  type StatusCategory,
  type Tally,
  tallyByCategory,
} from '@tail/domain';
import { asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import { cycleDays, cycleSettings, cycles, issues, projectStatuses } from '../db/schema/index.ts';
import { authorize, instanceToday, type ServiceContext } from './context.ts';
import { advanceCycles } from './cycle-advance.ts';
import { InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { announceProjectChange } from './live.ts';

export const UpdateCycleSettingsInput = CycleSettingsFields.partial();
export const UpdateCycleInput = z.object({ name: CycleName.optional() });
export const CYCLE_STATES = ['past', 'current', 'upcoming'] as const;
export const ListCyclesInput = z.object({ state: z.enum(CYCLE_STATES).optional() });

export type CycleRow = typeof cycles.$inferSelect;

/** A cycle as an issue shows it. */
export type CycleRef = Pick<CycleRow, 'id' | 'number' | 'name' | 'startDate' | 'endDate'>;

export type CycleProgress = Progress & {
  /** Issues and points in each status category that has any. */
  byCategory: Partial<Record<StatusCategory, Tally>>;
};

export type CycleView = CycleRef & {
  projectId: ProjectId;
  state: CycleState;
  /** Days left, counting today; 0 once it has ended. */
  daysLeft: number;
  progress: CycleProgress;
  /** Set once the cycle has ended and its open issues moved on. */
  stats: CycleStats | null;
  closedAt: Date | null;
  /** Scope and completed counts per day, oldest first, for burndown and burnup charts. */
  days: CycleDay[];
};

const EMPTY: CycleProgress = { total: 0, closed: 0, points: null, byCategory: {} };

/** A project's cycle settings; the defaults, with cycles off, when it has never saved any. */
export async function loadCycleSettings(
  db: Executor,
  projectId: ProjectId,
): Promise<CycleSettings> {
  const [row] = await db.select().from(cycleSettings).where(eq(cycleSettings.projectId, projectId));
  if (!row) return DEFAULT_CYCLE_SETTINGS;
  const { enabled, lengthWeeks, startWeekday, upcoming, cooldownDays } = row;
  return CycleSettingsFields.parse({ enabled, lengthWeeks, startWeekday, upcoming, cooldownDays });
}

export async function loadCycles(db: Executor, projectId: ProjectId): Promise<CycleRow[]> {
  return db
    .select()
    .from(cycles)
    .where(eq(cycles.projectId, projectId))
    .orderBy(asc(cycles.number));
}

export const cycleRef = ({ id, number, name, startDate, endDate }: CycleRef): CycleRef => ({
  id,
  number,
  name,
  startDate,
  endDate,
});

/** A cycle as an `issue.updated` event records it: its id, number, and name at the time. */
export const cycleChange = (c: CycleRef | null) =>
  c ? { id: c.id, number: c.number, name: c.name } : null;

/** Finds a cycle by `current`, number, or id; null when none matches. */
function pickCycle<C extends CycleRow>(
  rows: readonly C[],
  ref: CycleRefInput,
  today: string,
): C | undefined {
  if (ref === 'current') return currentCycle(rows, today);
  if (typeof ref === 'number') return rows.find((c) => c.number === ref);
  return rows.find((c) => c.id === ref);
}

const isOver = (cycle: CycleRow, today: string) =>
  cycle.closedAt !== null || cycleState(cycle, today) === 'past';

/**
 * The cycle a caller named for an issue. It must be the current cycle or an upcoming one, in a
 * project with cycles on.
 */
export async function resolveCycle(
  db: Executor,
  projectId: ProjectId,
  ref: CycleRefInput | null | undefined,
  today: string,
): Promise<CycleRef | null | undefined> {
  if (ref === undefined || ref === null) return ref;
  if (!(await loadCycleSettings(db, projectId)).enabled) {
    throw new InvalidInputError(
      'Cycles are off in this project. A maintainer can turn them on in Settings → Cycles.',
    );
  }
  const rows = await loadCycles(db, projectId);
  const open = rows.filter((c) => !isOver(c, today)).map(cycleLabel);
  const choices = `Open cycles: ${open.join(', ') || 'none'}.`;
  const found = pickCycle(rows, ref, today);
  if (!found) {
    throw new InvalidInputError(
      ref === 'current'
        ? `No cycle is running today. ${choices}`
        : `No cycle ${ref} in this project. ${choices}`,
    );
  }
  if (isOver(found, today)) {
    throw new InvalidInputError(`${cycleLabel(found)} has ended. ${choices}`);
  }
  return cycleRef(found);
}

async function progressByCycle(
  db: Executor,
  ids: readonly CycleId[],
): Promise<Map<CycleId, CycleProgress>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      cycleId: issues.cycleId,
      category: projectStatuses.category,
      estimate: issues.estimate,
    })
    .from(issues)
    .innerJoin(projectStatuses, eq(projectStatuses.id, issues.statusId))
    .where(inArray(issues.cycleId, [...ids]));
  const grouped = Map.groupBy(rows, (row) => row.cycleId as CycleId);
  return new Map(
    ids.map((id) => {
      const members = (grouped.get(id) ?? []).map((m) => ({
        category: m.category as StatusCategory,
        estimate: m.estimate,
      }));
      return [
        id,
        members.length === 0
          ? EMPTY
          : { ...progressOf(members), byCategory: tallyByCategory(members) },
      ];
    }),
  );
}

export async function daysByCycle(
  db: Executor,
  ids: readonly CycleId[],
): Promise<Map<CycleId, CycleDay[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select()
    .from(cycleDays)
    .where(inArray(cycleDays.cycleId, [...ids]))
    .orderBy(asc(cycleDays.date));
  const grouped = Map.groupBy(rows, (row) => row.cycleId);
  return new Map(
    ids.map((id) => [
      id,
      (grouped.get(id) ?? []).map((row) => ({
        date: row.date,
        scope: { issues: row.scopeIssues, points: row.scopePoints },
        completed: { issues: row.completedIssues, points: row.completedPoints },
      })),
    ]),
  );
}

async function toViews(db: Executor, rows: CycleRow[], today: string): Promise<CycleView[]> {
  const ids = rows.map((row) => row.id);
  const [progress, days] = await Promise.all([progressByCycle(db, ids), daysByCycle(db, ids)]);
  return rows.map((row) => ({
    ...cycleRef(row),
    projectId: row.projectId,
    state: row.closedAt ? 'past' : cycleState(row, today),
    daysLeft: daysLeft(row, today),
    progress: progress.get(row.id) ?? EMPTY,
    stats: row.stats,
    closedAt: row.closedAt,
    days: days.get(row.id) ?? [],
  }));
}

export function cycleService(ctx: ServiceContext) {
  const { db } = ctx;
  const today = () => instanceToday(ctx);

  async function cycleById(cycleId: CycleId): Promise<CycleRow> {
    const id = CycleIdSchema.safeParse(cycleId);
    const [row] = id.success ? await db.select().from(cycles).where(eq(cycles.id, id.data)) : [];
    if (!row) throw new NotFoundError('Cycle not found.');
    return row;
  }

  async function view(row: CycleRow): Promise<CycleView> {
    const [found] = await toViews(db, [row], today());
    if (!found) throw new NotFoundError('Cycle not found.');
    return found;
  }

  return {
    async settings(actor: Actor, projectId: ProjectId): Promise<CycleSettings> {
      await authorize(db, actor, projectId, 'issue.read');
      return loadCycleSettings(db, projectId);
    },

    /**
     * Saves the project's cycle settings. Turning cycles on, or changing them while on, creates
     * the current and upcoming cycles at once instead of waiting for the daily job. Cycles that
     * already exist keep their dates.
     */
    async updateSettings(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof UpdateCycleSettingsInput>,
    ): Promise<CycleSettings> {
      await authorize(db, actor, projectId, 'cycle.manage');
      const data = parseInput(UpdateCycleSettingsInput, input);
      const next = { ...(await loadCycleSettings(db, projectId)), ...data };
      await db.transaction(async (tx) => {
        await tx
          .insert(cycleSettings)
          .values({ projectId, ...next })
          .onConflictDoUpdate({ target: cycleSettings.projectId, set: next });
        await advanceCycles(tx, ctx, projectId, ctx.now?.() ?? new Date());
        await announceProjectChange(tx, projectId);
      });
      return next;
    },

    /** The project's cycles by number, each with its progress and, once ended, its stats. */
    async list(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ListCyclesInput> = {},
    ): Promise<CycleView[]> {
      await authorize(db, actor, projectId, 'issue.read');
      const { state } = parseInput(ListCyclesInput, input);
      const views = await toViews(db, await loadCycles(db, projectId), today());
      return state ? views.filter((v) => v.state === state) : views;
    },

    async get(actor: Actor, cycleId: CycleId): Promise<CycleView> {
      const row = await cycleById(cycleId);
      await authorize(db, actor, row.projectId, 'issue.read');
      return view(row);
    },

    /** The cycle a caller named: `current`, a number, or an id. */
    async find(actor: Actor, projectId: ProjectId, ref: CycleRefInput): Promise<CycleView> {
      await authorize(db, actor, projectId, 'issue.read');
      const found = pickCycle(await loadCycles(db, projectId), ref, today());
      if (!found) {
        throw new NotFoundError(
          ref === 'current' ? 'No cycle is running today.' : `No cycle ${ref} in this project.`,
        );
      }
      return view(found);
    },

    async update(
      actor: Actor,
      cycleId: CycleId,
      input: z.input<typeof UpdateCycleInput>,
    ): Promise<CycleView> {
      const row = await cycleById(cycleId);
      await authorize(db, actor, row.projectId, 'cycle.manage');
      const data = parseInput(UpdateCycleInput, input);
      if (data.name === undefined) return view(row);
      const updated = await db.transaction(async (tx) => {
        const [saved] = await tx
          .update(cycles)
          .set({ name: data.name })
          .where(eq(cycles.id, cycleId))
          .returning();
        await announceProjectChange(tx, row.projectId);
        return saved;
      });
      if (!updated) throw new NotFoundError('Cycle not found.');
      return view(updated);
    },

    /**
     * The daily job: for every project with cycles on, creates the cycles ahead, records each
     * starting cycle's issues, and ends cycles that are over. Running it again changes nothing.
     */
    async tick(now: Date = ctx.now?.() ?? new Date()): Promise<void> {
      const enabled = await db
        .select({ projectId: cycleSettings.projectId })
        .from(cycleSettings)
        .where(eq(cycleSettings.enabled, true));
      for (const { projectId } of enabled) {
        await db.transaction((tx) => advanceCycles(tx, ctx, projectId, now));
      }
    },
  };
}

export type CycleService = ReturnType<typeof cycleService>;

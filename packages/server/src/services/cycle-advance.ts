import {
  CycleSettingsFields,
  currentCycle,
  cycleStats,
  dayTally,
  isClosedCategory,
  type ProjectId,
  planCycles,
  type StatusCategory,
  SYSTEM_ACTOR,
  utcToday,
} from '@tail/domain';
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Executor, Transaction } from '../db/client.ts';
import {
  cycleDays,
  cycleSettings,
  cycleStartIssues,
  cycles,
  issues,
  projectStatuses,
} from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { recordActivity } from './activity.ts';
import { announceProjectChange } from './live.ts';

type CycleRow = typeof cycles.$inferSelect;

const snapshot = (c: CycleRow) => ({ id: c.id, number: c.number, name: c.name });

/** Keeps a cycle's scope and completed counts for `date`; a later run that day replaces them. */
async function recordDay(
  tx: Transaction,
  cycleId: CycleRow['id'],
  date: string,
  members: readonly { category: StatusCategory; estimate: number | null }[],
): Promise<void> {
  const { scope, completed } = dayTally(members);
  const values = {
    scopeIssues: scope.issues,
    scopePoints: scope.points,
    completedIssues: completed.issues,
    completedPoints: completed.points,
  };
  await tx
    .insert(cycleDays)
    .values({ cycleId, date, ...values })
    .onConflictDoUpdate({ target: [cycleDays.cycleId, cycleDays.date], set: values });
}

/** The status category and estimate of each issue in a cycle now. */
export async function categoriesOf(tx: Executor, cycleId: CycleRow['id']) {
  const rows = await tx
    .select({ category: projectStatuses.category, estimate: issues.estimate })
    .from(issues)
    .innerJoin(projectStatuses, eq(projectStatuses.id, issues.statusId))
    .where(eq(issues.cycleId, cycleId));
  return rows.map((r) => ({ category: r.category as StatusCategory, estimate: r.estimate }));
}

/** Records the issues a cycle has now as the ones it started with, once. */
async function recordScope(tx: Transaction, cycle: CycleRow, now: Date): Promise<void> {
  if (cycle.scopeRecordedAt !== null) return;
  await tx.execute(
    sql`insert into ${cycleStartIssues} (cycle_id, issue_id) select ${cycle.id}, ${issues.id} from ${issues} where ${issues.cycleId} = ${cycle.id} on conflict do nothing`,
  );
  await tx.update(cycles).set({ scopeRecordedAt: now }).where(eq(cycles.id, cycle.id));
}

/**
 * Ends a cycle that is over: keeps its stats, and moves its open issues into `next`, each with
 * an `issue.updated` event from Tail.
 */
async function closeCycle(
  tx: Transaction,
  ctx: { jobs: Pick<Jobs, 'enqueue'> },
  cycle: CycleRow,
  next: CycleRow,
  now: Date,
): Promise<void> {
  const members = await tx
    .select({
      issueId: issues.id,
      category: projectStatuses.category,
      estimate: issues.estimate,
      atStart: sql<boolean>`exists (select 1 from ${cycleStartIssues} where ${cycleStartIssues.cycleId} = ${cycle.id} and ${cycleStartIssues.issueId} = ${issues.id})`,
    })
    .from(issues)
    .innerJoin(projectStatuses, eq(projectStatuses.id, issues.statusId))
    .where(eq(issues.cycleId, cycle.id))
    .orderBy(asc(issues.number));
  const startedWith = await tx
    .select({ estimate: issues.estimate })
    .from(cycleStartIssues)
    .innerJoin(issues, eq(issues.id, cycleStartIssues.issueId))
    .where(eq(cycleStartIssues.cycleId, cycle.id));
  const typed = members.map((m) => ({ ...m, category: m.category as StatusCategory }));
  await recordDay(tx, cycle.id, cycle.endDate, typed);
  const carried = typed.filter((m) => !isClosedCategory(m.category)).map((m) => m.issueId);
  if (carried.length > 0) {
    await tx
      .update(issues)
      .set({ cycleId: next.id, version: sql`${issues.version} + 1` })
      .where(inArray(issues.id, carried));
  }
  for (const issueId of carried) {
    await recordActivity(tx, ctx, {
      projectId: cycle.projectId,
      issueId,
      actor: SYSTEM_ACTOR,
      kind: 'issue.updated',
      payload: {
        changes: { cycle: { from: snapshot(cycle), to: snapshot(next) } },
        reason: { cycleEnded: true },
      },
    });
  }
  await tx
    .update(cycles)
    .set({ closedAt: now, stats: cycleStats(typed, startedWith) })
    .where(eq(cycles.id, cycle.id));
}

/**
 * Brings one project's cycles up to `now`: creates the cycles planned ahead, ends each cycle
 * that is over, and records the issues of each cycle that has started. Takes the project's
 * settings row lock, so concurrent runs queue, and every step skips work already done, so a
 * rerun changes nothing.
 */
export async function advanceCycles(
  tx: Transaction,
  ctx: { jobs: Pick<Jobs, 'enqueue'> },
  projectId: ProjectId,
  now: Date,
): Promise<void> {
  const [row] = await tx
    .select()
    .from(cycleSettings)
    .where(eq(cycleSettings.projectId, projectId))
    .for('update');
  if (!row?.enabled) return;
  const settings = CycleSettingsFields.parse(row);
  const today = utcToday(now);
  const load = () =>
    tx.select().from(cycles).where(eq(cycles.projectId, projectId)).orderBy(asc(cycles.number));

  const planned = planCycles(settings, await load(), today);
  if (planned.length > 0) {
    await tx
      .insert(cycles)
      .values(planned.map((c) => ({ projectId, ...c })))
      .onConflictDoNothing();
  }
  const all = await load();
  const next = all.find((c) => c.endDate >= today);
  const over = all.filter((c) => c.endDate < today && c.closedAt === null);
  if (next) {
    for (const cycle of over) {
      await recordScope(tx, cycle, now);
      await closeCycle(tx, ctx, cycle, next, now);
    }
  }
  const started = await tx
    .select()
    .from(cycles)
    .where(
      and(
        eq(cycles.projectId, projectId),
        lte(cycles.startDate, today),
        isNull(cycles.scopeRecordedAt),
      ),
    );
  for (const cycle of started) await recordScope(tx, cycle, now);
  const current = currentCycle(
    all.filter((c) => c.closedAt === null),
    today,
  );
  if (current) await recordDay(tx, current.id, today, await categoriesOf(tx, current.id));
  if (planned.length > 0 || over.length > 0 || started.length > 0) {
    await announceProjectChange(tx, projectId);
  }
}

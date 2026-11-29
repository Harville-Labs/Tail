import {
  type Actor,
  DueDate,
  MilestoneDescription,
  MilestoneId,
  MilestoneState,
  MilestoneTitle,
  type Progress,
  type ProjectId,
  progressOf,
  type StatusCategory,
} from '@tail/domain';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Transaction } from '../db/client.ts';
import { issues, milestoneLinks, milestones, projectStatuses } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { recordActivity } from './activity.ts';
import { authorize, type ServiceContext } from './context.ts';
import {
  ConflictError,
  InvalidInputError,
  isUniqueViolation,
  NotFoundError,
  parseInput,
} from './errors.ts';
import { announceProjectChange } from './live.ts';
import { isSynced } from './sync-links.ts';

export const CreateMilestoneInput = z.object({
  title: MilestoneTitle,
  description: MilestoneDescription.default(''),
  dueDate: DueDate.nullable().default(null),
  state: MilestoneState.default('open'),
});
export const UpdateMilestoneInput = z.object({
  title: MilestoneTitle.optional(),
  description: MilestoneDescription.optional(),
  dueDate: DueDate.nullable().optional(),
  state: MilestoneState.optional(),
});
export const ListMilestonesInput = z.object({ state: MilestoneState.optional() });

/** A milestone as callers name it: its id, or its title. */
export const MilestoneInput = z.string().trim().min(1).max(255);

export type MilestoneRow = typeof milestones.$inferSelect;

/** A milestone as an issue shows it. */
export type MilestoneRef = Pick<MilestoneRow, 'id' | 'title' | 'state' | 'dueDate'>;

export type MilestoneView = Omit<MilestoneRow, 'projectId'> & {
  projectId: ProjectId;
  progress: Progress;
};

const EMPTY: Progress = { total: 0, closed: 0, points: null };

/** Each milestone's issue counts and estimate totals, from one grouped query. */
async function progressByMilestone(
  db: Executor,
  ids: readonly MilestoneId[],
): Promise<Map<MilestoneId, Progress>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      milestoneId: issues.milestoneId,
      category: projectStatuses.category,
      estimate: issues.estimate,
    })
    .from(issues)
    .innerJoin(projectStatuses, eq(projectStatuses.id, issues.statusId))
    .where(inArray(issues.milestoneId, [...ids]));
  const grouped = Map.groupBy(rows, (row) => row.milestoneId as MilestoneId);
  return new Map(
    ids.map((id) => {
      const members = grouped.get(id) ?? [];
      return [
        id,
        members.length === 0
          ? EMPTY
          : progressOf(
              members.map((m) => ({
                category: m.category as StatusCategory,
                estimate: m.estimate,
              })),
            ),
      ];
    }),
  );
}

async function withProgress(db: Executor, rows: MilestoneRow[]): Promise<MilestoneView[]> {
  const progress = await progressByMilestone(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({ ...row, progress: progress.get(row.id) ?? EMPTY }));
}

/** The project's milestones: open ones first, each group by due date, then title. */
export async function loadMilestones(db: Executor, projectId: ProjectId): Promise<MilestoneRow[]> {
  return db
    .select()
    .from(milestones)
    .where(eq(milestones.projectId, projectId))
    .orderBy(
      sql`${milestones.state} = 'closed'`,
      sql`${milestones.dueDate} asc nulls last`,
      asc(milestones.title),
    );
}

/**
 * Finds the milestone a caller named: by id, by exact title, or by a title that matches only
 * one milestone ignoring case.
 */
export function findMilestone<M extends { id: string; title: string }>(
  rows: readonly M[],
  ref: string,
): M {
  const lower = ref.trim().toLowerCase();
  const exact = rows.find((m) => m.id === ref || m.title === ref.trim());
  const loose = rows.filter((m) => m.title.toLowerCase() === lower);
  const found = exact ?? (loose.length === 1 ? loose[0] : undefined);
  if (!found) {
    const titles = rows.map((m) => m.title).join(', ') || 'none yet';
    throw new InvalidInputError(`No milestone "${ref}" in this project. Milestones: ${titles}.`);
  }
  return found;
}

async function milestoneProject(db: Executor, milestoneId: MilestoneId): Promise<ProjectId> {
  const id = MilestoneId.safeParse(milestoneId);
  const [row] = id.success
    ? await db
        .select({ projectId: milestones.projectId })
        .from(milestones)
        .where(eq(milestones.id, id.data))
    : [];
  if (!row) throw new NotFoundError('Milestone not found.');
  return row.projectId;
}

/** Queues a push of the milestone to every repository that has a copy of it. */
async function pushIfLinked(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  milestoneId: MilestoneId,
): Promise<void> {
  const [linked] = await tx
    .select({ n: count() })
    .from(milestoneLinks)
    .where(eq(milestoneLinks.milestoneId, milestoneId));
  if ((linked?.n ?? 0) > 0) await jobs.enqueue('sync.push-milestone', { milestoneId }, { tx });
}

function duplicateTitle(title: string, cause: unknown): ConflictError {
  return new ConflictError(`A milestone named "${title}" already exists in this project.`, {
    cause,
  });
}

export function milestoneService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

  async function save<T>(title: string | undefined, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateTitle(title ?? '', error);
      throw error;
    }
  }

  async function view(milestoneId: MilestoneId): Promise<MilestoneView> {
    const rows = await db.select().from(milestones).where(eq(milestones.id, milestoneId));
    const [found] = await withProgress(db, rows);
    if (!found) throw new NotFoundError('Milestone not found.');
    return found;
  }

  return {
    async list(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ListMilestonesInput> = {},
    ): Promise<MilestoneView[]> {
      await authorize(db, actor, projectId, 'issue.read');
      const { state } = parseInput(ListMilestonesInput, input);
      const rows = await loadMilestones(db, projectId);
      return withProgress(db, state ? rows.filter((row) => row.state === state) : rows);
    },

    async get(actor: Actor, milestoneId: MilestoneId): Promise<MilestoneView> {
      await authorize(db, actor, await milestoneProject(db, milestoneId), 'issue.read');
      return view(milestoneId);
    },

    /** The milestone a caller named by id or title. */
    async find(actor: Actor, projectId: ProjectId, ref: string): Promise<MilestoneView> {
      await authorize(db, actor, projectId, 'issue.read');
      const found = findMilestone(await loadMilestones(db, projectId), ref);
      return view(found.id);
    },

    async create(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof CreateMilestoneInput>,
    ): Promise<MilestoneView> {
      await authorize(db, actor, projectId, 'milestone.manage');
      const data = parseInput(CreateMilestoneInput, input);
      const id = await save(data.title, () =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .insert(milestones)
            .values({ projectId, ...data })
            .returning({ id: milestones.id });
          if (!row) throw new Error('Inserting the milestone returned no row.');
          await announceProjectChange(tx, projectId);
          return row.id;
        }),
      );
      return view(id);
    },

    /** Changes a milestone and pushes it to every repository with a copy. */
    async update(
      actor: Actor,
      milestoneId: MilestoneId,
      input: z.input<typeof UpdateMilestoneInput>,
    ): Promise<MilestoneView> {
      const projectId = await milestoneProject(db, milestoneId);
      await authorize(db, actor, projectId, 'milestone.manage');
      const data = parseInput(UpdateMilestoneInput, input);
      if (Object.values(data).every((value) => value === undefined)) return view(milestoneId);
      await save(data.title, () =>
        db.transaction(async (tx) => {
          const updated = await tx
            .update(milestones)
            .set(data)
            .where(eq(milestones.id, milestoneId))
            .returning({ id: milestones.id });
          if (updated.length === 0) throw new NotFoundError('Milestone not found.');
          await pushIfLinked(tx, jobs, milestoneId);
          await announceProjectChange(tx, projectId);
        }),
      );
      return view(milestoneId);
    },

    /**
     * Deletes a milestone. Its issues lose it, each with an `issue.updated` event and a push if
     * synced, and the deletion of its copy in every repository that has one is queued.
     */
    async remove(actor: Actor, milestoneId: MilestoneId): Promise<void> {
      const projectId = await milestoneProject(db, milestoneId);
      await authorize(db, actor, projectId, 'milestone.manage');
      await db.transaction(async (tx) => {
        const [milestone] = await tx
          .select()
          .from(milestones)
          .where(eq(milestones.id, milestoneId))
          .for('update');
        if (!milestone) throw new NotFoundError('Milestone not found.');
        const links = await tx
          .select({
            integrationId: milestoneLinks.integrationId,
            externalId: milestoneLinks.externalId,
          })
          .from(milestoneLinks)
          .where(eq(milestoneLinks.milestoneId, milestoneId));
        for (const link of links) await jobs.enqueue('sync.delete-milestone', link, { tx });
        const affected = await tx
          .update(issues)
          .set({ milestoneId: null, version: sql`${issues.version} + 1` })
          .where(eq(issues.milestoneId, milestoneId))
          .returning({ id: issues.id });
        const from = { id: milestone.id, title: milestone.title };
        for (const { id: issueId } of affected) {
          await recordActivity(tx, ctx, {
            projectId,
            issueId,
            actor,
            kind: 'issue.updated',
            payload: { changes: { milestone: { from, to: null } } },
          });
          if (await isSynced(tx, issueId)) {
            await jobs.enqueue('sync.push-issue', { issueId }, { tx });
          }
        }
        await tx.delete(milestones).where(eq(milestones.id, milestoneId));
        await announceProjectChange(tx, projectId);
      });
    },

    /**
     * The milestone with this exact title, created with `fields` when the project has none. Used
     * by sync, which matches milestones by title.
     */
    async ensure(
      actor: Actor,
      projectId: ProjectId,
      fields: z.input<typeof CreateMilestoneInput>,
    ): Promise<MilestoneView> {
      await authorize(db, actor, projectId, 'milestone.manage');
      const data = parseInput(CreateMilestoneInput, fields);
      await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(milestones)
          .values({ projectId, ...data })
          .onConflictDoNothing()
          .returning({ id: milestones.id });
        if (inserted.length > 0) await announceProjectChange(tx, projectId);
      });
      const [row] = await db
        .select({ id: milestones.id })
        .from(milestones)
        .where(and(eq(milestones.projectId, projectId), eq(milestones.title, data.title)));
      if (!row) throw new Error(`Ensuring milestone "${data.title}" left no row.`);
      return view(row.id);
    },
  };
}

export type MilestoneService = ReturnType<typeof milestoneService>;

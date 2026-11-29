import {
  type Actor,
  boardOrder,
  closeReasonOf,
  DEFAULT_STATUSES,
  type ProjectId,
  type ProjectStatus,
  removalProblem,
  reorderStatus,
  StatusCategory,
  StatusColor,
  StatusId,
  StatusName,
  type StatusRef,
  syncStateOf,
  toWorkflow,
  type Workflow,
} from '@tail/domain';
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Transaction } from '../db/client.ts';
import { issues, projectStatuses } from '../db/schema/index.ts';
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

const Color = StatusColor.transform((c) => c.toLowerCase());

export const CreateStatusInput = z.object({
  name: StatusName,
  category: StatusCategory,
  color: Color.default('#8b8d98'),
});
export const UpdateStatusInput = z.object({ name: StatusName.optional(), color: Color.optional() });
export const ReorderStatusInput = z.object({ index: z.number().int().min(0).max(1000) });
export const RemoveStatusInput = z.object({ replacementId: StatusId.nullable().default(null) });

/** A status as callers name it: its id, or its name in any case. */
export const StatusInput = z.string().trim().min(1).max(64);

const columns = {
  id: projectStatuses.id,
  name: projectStatuses.name,
  category: projectStatuses.category,
  color: projectStatuses.color,
  position: projectStatuses.position,
};

/** The project's statuses in board order. */
export async function loadStatuses(db: Executor, projectId: ProjectId): Promise<ProjectStatus[]> {
  const rows = await db
    .select(columns)
    .from(projectStatuses)
    .where(eq(projectStatuses.projectId, projectId));
  return boardOrder(rows);
}

export async function loadWorkflow(db: Executor, projectId: ProjectId): Promise<Workflow> {
  return toWorkflow(await loadStatuses(db, projectId));
}

/** Gives a new project one status per category. */
export async function seedStatuses(tx: Transaction, projectId: ProjectId): Promise<void> {
  await tx
    .insert(projectStatuses)
    .values(DEFAULT_STATUSES.map((s) => ({ projectId, ...s, position: 0 })));
}

/** Finds the status a caller named by id or by name, case-insensitively. */
export function findStatus(statuses: readonly ProjectStatus[], ref: string): ProjectStatus {
  const lower = ref.trim().toLowerCase();
  const found =
    statuses.find((s) => s.id === ref) ?? statuses.find((s) => s.name.toLowerCase() === lower);
  if (!found) {
    const names = statuses.map((s) => s.name).join(', ');
    throw new InvalidInputError(`No status "${ref}" in this project. Statuses: ${names}.`);
  }
  return found;
}

export const statusRef = ({ id, name, category }: StatusRef): StatusRef => ({
  id,
  name,
  category,
});

function duplicateName(name: string, cause: unknown): ConflictError {
  return new ConflictError(`A status named "${name}" already exists in this project.`, { cause });
}

async function statusProject(db: Executor, statusId: StatusId): Promise<ProjectId> {
  const [row] = await db
    .select({ projectId: projectStatuses.projectId })
    .from(projectStatuses)
    .where(eq(projectStatuses.id, statusId));
  if (!row) throw new NotFoundError('Status not found.');
  return row.projectId;
}

export function statusService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

  async function save<T>(name: string | undefined, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateName(name ?? '', error);
      throw error;
    }
  }

  return {
    async list(actor: Actor, projectId: ProjectId): Promise<ProjectStatus[]> {
      await authorize(db, actor, projectId, 'issue.read');
      return loadStatuses(db, projectId);
    },

    /** Adds a status at the end of its category. */
    async create(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof CreateStatusInput>,
    ): Promise<ProjectStatus> {
      await authorize(db, actor, projectId, 'status.manage');
      const data = parseInput(CreateStatusInput, input);
      return save(data.name, () =>
        db.transaction(async (tx) => {
          const [last] = await tx
            .select({ position: sql<number>`coalesce(max(${projectStatuses.position}), -1)` })
            .from(projectStatuses)
            .where(
              and(
                eq(projectStatuses.projectId, projectId),
                eq(projectStatuses.category, data.category),
              ),
            );
          const [row] = await tx
            .insert(projectStatuses)
            .values({ projectId, ...data, position: (last?.position ?? -1) + 1 })
            .returning(columns);
          if (!row) throw new Error('Inserting the status returned no row.');
          await announceProjectChange(tx, projectId);
          return row;
        }),
      );
    },

    async update(
      actor: Actor,
      statusId: StatusId,
      input: z.input<typeof UpdateStatusInput>,
    ): Promise<ProjectStatus> {
      const projectId = await statusProject(db, statusId);
      await authorize(db, actor, projectId, 'status.manage');
      const data = parseInput(UpdateStatusInput, input);
      return save(data.name, () =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .update(projectStatuses)
            .set(data)
            .where(eq(projectStatuses.id, statusId))
            .returning(columns);
          if (!row) throw new NotFoundError('Status not found.');
          await announceProjectChange(tx, projectId);
          return row;
        }),
      );
    },

    /** Moves a status to `index` within its category and returns the project's statuses. */
    async reorder(
      actor: Actor,
      statusId: StatusId,
      input: z.input<typeof ReorderStatusInput>,
    ): Promise<ProjectStatus[]> {
      const projectId = await statusProject(db, statusId);
      await authorize(db, actor, projectId, 'status.manage');
      const { index } = parseInput(ReorderStatusInput, input);
      await db.transaction(async (tx) => {
        const statuses = await loadStatuses(tx, projectId);
        for (const move of reorderStatus(statuses, statusId, index)) {
          await tx
            .update(projectStatuses)
            .set({ position: move.position })
            .where(eq(projectStatuses.id, move.id));
        }
        await announceProjectChange(tx, projectId);
      });
      return loadStatuses(db, projectId);
    },

    /** How many issues are in each of the project's statuses. */
    async issueCounts(actor: Actor, projectId: ProjectId): Promise<Map<StatusId, number>> {
      await authorize(db, actor, projectId, 'issue.read');
      const rows = await db
        .select({ statusId: issues.statusId, count: count() })
        .from(issues)
        .where(eq(issues.projectId, projectId))
        .groupBy(issues.statusId);
      return new Map(rows.map((r) => [r.statusId, r.count]));
    },

    /**
     * Deletes a status. Its issues move to `replacementId`; an issue that moves between open and
     * closed gets `closed_at` set or cleared, an `issue.updated` event, and a sync push.
     */
    async remove(
      actor: Actor,
      statusId: StatusId,
      input: z.input<typeof RemoveStatusInput> = {},
    ): Promise<void> {
      const projectId = await statusProject(db, statusId);
      await authorize(db, actor, projectId, 'status.manage');
      const { replacementId } = parseInput(RemoveStatusInput, input);
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`select 1 from ${projectStatuses} where ${projectStatuses.projectId} = ${projectId} for update`,
        );
        const statuses = await loadStatuses(tx, projectId);
        const moving = await tx
          .select({ id: issues.id })
          .from(issues)
          .where(eq(issues.statusId, statusId))
          .for('update');
        const problem = removalProblem(statuses, statusId, moving.length, replacementId);
        if (problem) throw new InvalidInputError(problem);
        const from = statuses.find((s) => s.id === statusId);
        const to = statuses.find((s) => s.id === replacementId);
        if (from && to && moving.length > 0) {
          const flips = syncStateOf(from) !== syncStateOf(to);
          const reasonChanges = closeReasonOf(from) !== closeReasonOf(to);
          const ids = moving.map((m) => m.id);
          await tx
            .update(issues)
            .set({
              statusId: to.id,
              version: sql`${issues.version} + 1`,
              ...(flips && { closedAt: syncStateOf(to) === 'closed' ? new Date() : null }),
            })
            .where(inArray(issues.id, ids));
          if (flips || reasonChanges) {
            for (const issueId of ids) {
              await recordActivity(tx, ctx, {
                projectId,
                issueId,
                actor,
                kind: 'issue.updated',
                payload: { changes: { status: { from: statusRef(from), to: statusRef(to) } } },
              });
              if (await isSynced(tx, issueId)) {
                await jobs.enqueue('sync.push-issue', { issueId }, { tx });
              }
            }
          }
        }
        await tx.delete(projectStatuses).where(eq(projectStatuses.id, statusId));
        await announceProjectChange(tx, projectId);
      });
    },
  };
}

export type StatusService = ReturnType<typeof statusService>;

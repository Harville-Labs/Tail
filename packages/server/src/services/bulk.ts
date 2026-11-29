import {
  type Actor,
  actorRef,
  BULK_LIMIT,
  BulkActionId,
  BulkChanges,
  type BulkFields,
  type BulkOutcome,
  describeBulkResult,
  type FieldDiff,
  IssueId,
  isEmptyDiff,
  nextLabels,
  type ProjectId,
  parseFilters,
  planIssue,
  type ResolvedChanges,
  toListInput,
  undoChanges,
} from '@tail/domain';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Transaction } from '../db/client.ts';
import { bulkActions, issues } from '../db/schema/index.ts';
import { lockIssue, resolveBulkChanges } from './bulk-changes.ts';
import { authorize, instanceToday, type ServiceContext } from './context.ts';
import { type DeletePlan, planDeletes } from './delete-plan.ts';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  parseInput,
  ServiceError,
} from './errors.ts';
import { ListIssuesInput, listConditions } from './issue-filters.ts';
import { updateIssue } from './issue-update.ts';
import { deleteIssue } from './issues.ts';
import { announceBulk } from './live.ts';
import { setIssueParent } from './relations.ts';
import { loadStatuses } from './statuses.ts';

/** How long after a bulk action its author may undo it. The web app offers Undo for 10 seconds. */
export const UNDO_WINDOW_SECONDS = 60;

const Target = {
  ids: z.array(IssueId).min(1).max(BULK_LIMIT).optional(),
  /** A list page's filter query string, like `priority=high&state=open`. */
  query: z.string().max(2000).optional(),
};
const oneTarget = (v: { ids?: unknown; query?: unknown }) =>
  (v.ids === undefined) !== (v.query === undefined);
const TARGET_MESSAGE = 'Give either ids or a filter query, not both.';

export const BulkUpdateInput = z
  .strictObject({ ...Target, changes: BulkChanges, dryRun: z.boolean().default(false) })
  .refine(oneTarget, TARGET_MESSAGE);
export const BulkDeleteInput = z.strictObject(Target).refine(oneTarget, TARGET_MESSAGE);

export type BulkIssueResult = {
  issueId: IssueId;
  /** Null when the issue is not in this project. */
  key: string | null;
  outcome: BulkOutcome;
  /** Why it was skipped. */
  reason?: string;
  /** The fields that changed, or would change on a dry run. */
  diff?: FieldDiff;
};

export type BulkResult = {
  /** Null on a dry run, or when nothing changed. Pass it to `undo`. */
  bulkActionId: BulkActionId | null;
  dryRun: boolean;
  /** One line for people: "Moved 23 issues to Done; 2 skipped: no permission". */
  message: string;
  changed: number;
  unchanged: number;
  skipped: number;
  results: BulkIssueResult[];
};

class DryRun extends Error {
  constructor(readonly result: BulkResult) {
    super('dry run');
  }
}

function skipReason(caught: ServiceError): string {
  if (caught instanceof ForbiddenError) return 'no permission';
  if (caught instanceof NotFoundError) return 'not in this project';
  return caught.message;
}

type Plan = { issueId: IssueId; changes: (current: BulkFields) => ResolvedChanges };

/**
 * Bulk edit and delete on a project's issues. One call is one transaction; each issue goes
 * through the same service path as a single edit, inside its own savepoint, so an issue the actor
 * may not change is skipped and reported while a real failure rolls back every issue.
 */
export function bulkService(ctx: ServiceContext) {
  const { db, jobs } = ctx;

  async function targets(
    projectId: ProjectId,
    input: { ids?: IssueId[] | undefined; query?: string | undefined },
  ): Promise<IssueId[]> {
    if (input.ids) return [...new Set(input.ids)];
    const filters = parseInput(
      ListIssuesInput,
      toListInput(parseFilters(new URLSearchParams(input.query))),
    );
    const where = and(...listConditions(db, projectId, filters, await loadStatuses(db, projectId)));
    const [total] = await db.select({ n: count() }).from(issues).where(where);
    const n = total?.n ?? 0;
    if (n > BULK_LIMIT) {
      throw new InvalidInputError(
        `This filter matches ${n} issues, and a bulk action changes at most ${BULK_LIMIT}. Narrow the filter and try again.`,
      );
    }
    const rows = await db
      .select({ id: issues.id })
      .from(issues)
      .where(where)
      .orderBy(asc(issues.number));
    return rows.map((r) => r.id);
  }

  /** Applies each plan in its own savepoint and records what changed under `bulkActionId`. */
  async function run(
    tx: Transaction,
    actor: Actor,
    projectId: ProjectId,
    bulkActionId: BulkActionId,
    plans: readonly Plan[],
  ): Promise<BulkIssueResult[]> {
    const results: BulkIssueResult[] = [];
    for (const { issueId, changes } of plans) {
      try {
        const result = await tx.transaction(async (sp): Promise<BulkIssueResult> => {
          const locked = await lockIssue(sp, projectId, issueId);
          if (!locked) throw new NotFoundError('Issue not found.');
          const resolved = changes(locked.fields);
          const diff = planIssue(locked.fields, resolved);
          if (isEmptyDiff(diff)) return { issueId, key: locked.key, outcome: 'unchanged' };
          const { parentId, labels, ...fields } = diff;
          const update = {
            version: locked.version,
            ...(fields.statusId && { status: fields.statusId.to }),
            ...(fields.priority && { priority: fields.priority.to }),
            ...(fields.type && { type: fields.type.to }),
            ...(fields.assigneeId && { assigneeId: fields.assigneeId.to }),
            ...(fields.milestoneId && { milestone: fields.milestoneId.to }),
            ...(fields.dueDate && { dueDate: fields.dueDate.to }),
            ...(fields.estimate && { estimate: fields.estimate.to }),
            ...(fields.cycleId && { cycle: fields.cycleId.to }),
            ...(labels && {
              labelIds: nextLabels(locked.fields.labelIds, labels.added, labels.removed),
            }),
          };
          if (Object.keys(update).length > 1) {
            await updateIssue(sp, ctx, actor, issueId, update, { bulkActionId });
          }
          if (parentId) {
            await setIssueParent(sp, ctx, actor, issueId, parentId.to, bulkActionId);
          }
          return { issueId, key: locked.key, outcome: 'changed', diff };
        });
        results.push(result);
      } catch (caught) {
        if (!(caught instanceof ServiceError)) throw caught;
        results.push({ issueId, key: null, outcome: 'skipped', reason: skipReason(caught) });
      }
    }
    return results;
  }

  function summarise(
    bulkActionId: BulkActionId | null,
    dryRun: boolean,
    results: BulkIssueResult[],
    describe: Omit<Parameters<typeof describeBulkResult>[0], 'changed' | 'skipped'>,
  ): BulkResult {
    const of = (outcome: BulkOutcome) => results.filter((r) => r.outcome === outcome);
    const changed = of('changed').length;
    const skipped = of('skipped');
    return {
      bulkActionId,
      dryRun,
      message: describeBulkResult({
        ...describe,
        changed,
        skipped: skipped.map((r) => r.reason ?? 'skipped'),
      }),
      changed,
      unchanged: of('unchanged').length,
      skipped: skipped.length,
      results,
    };
  }

  /**
   * Opens the bulk action's record, runs the plans, then stores what changed, announces it once,
   * and queues one grouped fan-out. With nothing changed the record is dropped.
   */
  async function record(
    tx: Transaction,
    actor: Actor,
    projectId: ProjectId,
    kind: 'update' | 'undo',
    phrases: string[],
    plans: readonly Plan[],
    undoOf?: BulkActionId,
  ): Promise<{ id: BulkActionId | null; results: BulkIssueResult[] }> {
    const [row] = await tx
      .insert(bulkActions)
      .values({ projectId, actor: actorRef(actor), kind, phrases, items: [], undoOf })
      .returning({ id: bulkActions.id });
    if (!row) throw new Error('Inserting the bulk action returned no row.');
    const results = await run(tx, actor, projectId, row.id, plans);
    const items = results.flatMap((r) => (r.diff ? [{ issueId: r.issueId, diff: r.diff }] : []));
    if (items.length === 0) {
      await tx.delete(bulkActions).where(eq(bulkActions.id, row.id));
      return { id: null, results };
    }
    await tx.update(bulkActions).set({ items }).where(eq(bulkActions.id, row.id));
    await announceBulk(
      tx,
      projectId,
      items.map((i) => i.issueId),
    );
    await jobs.enqueue('bulk-action.fan-out', { bulkActionId: row.id }, { tx });
    return { id: row.id, results };
  }

  return {
    /**
     * Changes the same fields on many issues, named by id or by a filter query (at most
     * BULK_LIMIT). A bulk action overwrites only the fields it names, at each issue's current
     * version. `dryRun` runs every check and returns what would change, then rolls back.
     */
    async update(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof BulkUpdateInput>,
    ): Promise<BulkResult> {
      await authorize(db, actor, projectId, 'issue.read');
      const data = parseInput(BulkUpdateInput, input);
      const ids = await targets(projectId, data);
      const { resolved, phrases, movedTo } = await resolveBulkChanges(
        db,
        projectId,
        data.changes,
        instanceToday(ctx),
      );
      const plans = ids.map((issueId) => ({ issueId, changes: () => resolved }));
      const describe = { kind: 'update' as const, movedTo, phrases };
      try {
        return await db.transaction(async (tx) => {
          const { id, results } = await record(tx, actor, projectId, 'update', phrases, plans);
          if (data.dryRun) throw new DryRun(summarise(null, true, results, describe));
          return summarise(id, false, results, describe);
        });
      } catch (caught) {
        if (caught instanceof DryRun) return caught.result;
        throw caught;
      }
    },

    /** What deleting these issues does to their copies in GitHub and GitLab. */
    async deletePlan(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof BulkDeleteInput>,
    ): Promise<DeletePlan> {
      await authorize(db, actor, projectId, 'issue.read');
      const ids = await targets(projectId, parseInput(BulkDeleteInput, input));
      return planDeletes(db, projectId, ids);
    },

    /** Deletes many issues; each needs `issue.delete`. Deleting cannot be undone. */
    async remove(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof BulkDeleteInput>,
    ): Promise<BulkResult> {
      await authorize(db, actor, projectId, 'issue.read');
      const ids = await targets(projectId, parseInput(BulkDeleteInput, input));
      return db.transaction(async (tx) => {
        const results: BulkIssueResult[] = [];
        for (const issueId of ids) {
          try {
            const key = await tx.transaction(async (sp) => {
              const locked = await lockIssue(sp, projectId, issueId);
              if (!locked) throw new NotFoundError('Issue not found.');
              await authorize(sp, actor, projectId, 'issue.delete');
              await deleteIssue(sp, ctx, issueId);
              return locked.key;
            });
            results.push({ issueId, key, outcome: 'changed' });
          } catch (caught) {
            if (!(caught instanceof ServiceError)) throw caught;
            results.push({ issueId, key: null, outcome: 'skipped', reason: skipReason(caught) });
          }
        }
        const deleted = results.filter((r) => r.outcome === 'changed').map((r) => r.issueId);
        await announceBulk(tx, projectId, deleted, true);
        return summarise(null, false, results, { kind: 'delete', phrases: [] });
      });
    },

    /**
     * Reverts a bulk action: exactly the fields it changed, on exactly the issues it changed, as
     * one new bulk action. A field someone changed since is left as they left it. Only the
     * action's author may undo it, once, within UNDO_WINDOW_SECONDS.
     */
    async undo(actor: Actor, bulkActionId: BulkActionId, now = new Date()): Promise<BulkResult> {
      const id = parseInput(BulkActionId, bulkActionId);
      const [original] = await db.select().from(bulkActions).where(eq(bulkActions.id, id));
      const mine =
        original &&
        actor.kind === 'user' &&
        original.actor.kind === 'user' &&
        original.actor.userId === actor.userId;
      if (!original || !mine) throw new NotFoundError('Bulk action not found.');
      await authorize(db, actor, original.projectId, 'issue.read');
      if (original.kind !== 'update')
        throw new InvalidInputError('Only a bulk edit can be undone.');
      if (now.getTime() - original.createdAt.getTime() > UNDO_WINDOW_SECONDS * 1000) {
        throw new ConflictError('It is too late to undo this bulk action.');
      }
      const plans = original.items.map(({ issueId, diff }) => ({
        issueId,
        changes: (current: BulkFields) => undoChanges(current, diff),
      }));
      return db.transaction(async (tx) => {
        const marked = await tx
          .update(bulkActions)
          .set({ undoneAt: now })
          .where(and(eq(bulkActions.id, id), isNull(bulkActions.undoneAt)))
          .returning({ id: bulkActions.id });
        if (marked.length === 0) {
          throw new ConflictError('This bulk action was already undone.');
        }
        const { id: undoId, results } = await record(
          tx,
          actor,
          original.projectId,
          'undo',
          ['undid an earlier bulk change'],
          plans,
          id,
        );
        return summarise(undoId, false, results, { kind: 'undo', phrases: [] });
      });
    },
  };
}

export type BulkService = ReturnType<typeof bulkService>;

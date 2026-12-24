import {
  type Actor,
  allows,
  type BulkActionId,
  formatIssueKey,
  IssueId,
  isClosedCategory,
  type Progress,
  type ProjectId,
  parentProblem,
  progressOf,
  type RelatedAs,
  RelationSide,
  relationProblem,
  sideFor,
  storedRelation,
} from "@tail/domain";
import { and, asc, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Executor, Transaction } from "../db/client.ts";
import { issueRelations, issues, projectStatuses, projects } from "../db/schema/index.ts";
import { recordActivity } from "./activity.ts";
import { authorize, issueProjectId, loadAccess, type ServiceContext } from "./context.ts";
import { InvalidInputError, NotFoundError, parseInput } from "./errors.ts";
import type { IssueStatusView } from "./issue-view.ts";
import type { IssueService } from "./issues.ts";
import { loadWorkflow } from "./statuses.ts";
import { isSynced } from "./sync-links.ts";

/** Another issue in a relation, with what the issue page draws for it. */
export type RelatedIssue = {
  id: IssueId;
  projectId: ProjectId;
  key: string;
  title: string;
  status: IssueStatusView;
  /** Points, when it has an estimate. */
  estimate: number | null;
};

export type IssueRelationsView = {
  parent: RelatedIssue | null;
  subIssues: RelatedIssue[];
  progress: Progress;
  relations: Record<RelationSide, RelatedIssue[]>;
  /** Related issues in projects the reader can't see, counted so the page can say so. */
  hidden: number;
};

export const SetParentInput = z.object({ parentId: IssueId.nullable() });
export const RelationInput = z.object({ side: RelationSide, issueId: IssueId });

/** How many issues the picker offers; it searches among the most recently updated. */
const CANDIDATES = 500;

/** How deep `ancestors` looks before giving up; deeper trees are refused as loops. */
const MAX_DEPTH = 1000;

async function ancestorsOf(db: Executor, issueId: IssueId): Promise<IssueId[]> {
  const rows = await db.execute<{ id: IssueId }>(sql`
    with recursive up(id, parent_id, depth) as (
      select ${issues.id}, ${issues.parentId}, 0 from ${issues} where ${issues.id} = ${issueId}
      union all
      select i.id, i.parent_id, up.depth + 1 from ${issues} i join up on i.id = up.parent_id
      where up.depth < ${MAX_DEPTH}
    )
    select id from up where depth > 0 order by depth`);
  return rows.map((row) => row.id);
}

async function related(db: Executor, ids: readonly IssueId[]): Promise<RelatedIssue[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: issues.id,
      projectId: issues.projectId,
      number: issues.number,
      title: issues.title,
      estimate: issues.estimate,
      projectKey: projects.key,
      status: {
        id: projectStatuses.id,
        name: projectStatuses.name,
        category: projectStatuses.category,
        color: projectStatuses.color,
      },
    })
    .from(issues)
    .innerJoin(projects, eq(projects.id, issues.projectId))
    .innerJoin(projectStatuses, eq(projectStatuses.id, issues.statusId))
    .where(inArray(issues.id, [...ids]))
    .orderBy(asc(projects.key), asc(issues.number));
  return rows.map(({ number, projectKey, ...row }) => ({
    ...row,
    key: formatIssueKey({ projectKey, number }),
  }));
}

async function issueRow(db: Executor, issueId: IssueId) {
  const [row] = await db
    .select({ id: issues.id, projectId: issues.projectId })
    .from(issues)
    .where(eq(issues.id, issueId));
  if (!row) throw new NotFoundError("Issue not found.");
  return row;
}

type RelationNote = {
  on: { id: IssueId; projectId: ProjectId };
  relation: RelatedAs;
  action: "added" | "removed";
  other: IssueId;
};

async function noteRelated(
  tx: Transaction,
  ctx: Pick<ServiceContext, "jobs">,
  actor: Actor,
  { on, relation, action, other }: RelationNote,
  bulkActionId?: BulkActionId,
): Promise<void> {
  const [row] = await related(tx, [other]);
  if (!row) throw new NotFoundError("Issue not found.");
  await recordActivity(tx, ctx, {
    projectId: on.projectId,
    issueId: on.id,
    actor,
    kind: "issue.related",
    payload: { relation, action, issue: { id: other, key: row.key } },
    bulkActionId,
  });
}

async function pushIfIssueSynced(
  tx: Transaction,
  ctx: Pick<ServiceContext, "jobs">,
  issueId: IssueId,
): Promise<void> {
  if (await isSynced(tx, issueId)) await ctx.jobs.enqueue("sync.push-issue", { issueId }, { tx });
}

/**
 * Makes the issue a sub-issue of `parentId`, or a top-level issue with null, inside `tx`. Holds
 * the project's advisory lock so two concurrent changes can't make a loop between them.
 */
export async function setIssueParent(
  tx: Transaction,
  ctx: Pick<ServiceContext, "jobs">,
  actor: Actor,
  childId: IssueId,
  parentId: IssueId | null,
  bulkActionId?: BulkActionId,
): Promise<void> {
  const child = await issueRow(tx, childId);
  await authorize(tx, actor, child.projectId, "issue.edit");
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${child.projectId}, 2))`);
  const [current] = await tx
    .select({ parentId: issues.parentId })
    .from(issues)
    .where(eq(issues.id, childId));
  const before = current?.parentId ?? null;
  if (before === parentId) return;
  if (parentId) {
    const parent = await issueRow(tx, parentId);
    const problem = parentProblem({
      child,
      parent,
      parentAncestors: await ancestorsOf(tx, parentId),
    });
    if (problem) throw new InvalidInputError(problem);
  }
  await tx.update(issues).set({ parentId }).where(eq(issues.id, childId));
  const note = (change: RelationNote) => noteRelated(tx, ctx, actor, change, bulkActionId);
  if (before) {
    await note({ on: child, relation: "parent", action: "removed", other: before });
    await note({
      on: { id: before, projectId: child.projectId },
      relation: "sub_issue",
      action: "removed",
      other: childId,
    });
  }
  if (parentId) {
    await note({ on: child, relation: "parent", action: "added", other: parentId });
    await note({
      on: { id: parentId, projectId: child.projectId },
      relation: "sub_issue",
      action: "added",
      other: childId,
    });
  }
  await pushIfIssueSynced(tx, ctx, childId);
}

/**
 * Parents and sub-issues, and the blocks and duplicates relations between issues. Changing either
 * end's relations takes `issue.edit` on the issue being edited and `issue.read` on the other.
 */
export function relationService(ctx: ServiceContext, issueService: IssueService) {
  const { db } = ctx;

  const note = (tx: Transaction, actor: Actor, change: RelationNote) =>
    noteRelated(tx, ctx, actor, change);

  const pushIfSynced = (tx: Transaction, issueId: IssueId) => pushIfIssueSynced(tx, ctx, issueId);

  /** Readable related issues, and how many others the actor may not see. */
  async function visible(actor: Actor, list: RelatedIssue[]) {
    const access = new Map<ProjectId, boolean>();
    for (const projectId of new Set(list.map((issue) => issue.projectId))) {
      access.set(projectId, allows(await loadAccess(db, actor, projectId), "issue.read"));
    }
    const shown = list.filter((issue) => access.get(issue.projectId));
    return { shown, hidden: list.length - shown.length };
  }

  return {
    /**
     * Issues the picker on an issue page offers: recently updated issues in the projects the actor
     * can read, or only the issue's own project for a parent.
     */
    async candidates(
      actor: Actor,
      issueId: IssueId,
      options: { sameProject: boolean },
    ): Promise<RelatedIssue[]> {
      const projectId = await issueProjectId(db, issueId);
      await authorize(db, actor, projectId, "issue.read");
      const projectIds = options.sameProject
        ? [projectId]
        : (await db.select({ id: projects.id }).from(projects)).map((p) => p.id);
      const readable: ProjectId[] = [];
      for (const id of projectIds) {
        if (allows(await loadAccess(db, actor, id), "issue.read")) readable.push(id);
      }
      const rows = await db
        .select({ id: issues.id })
        .from(issues)
        .where(and(inArray(issues.projectId, readable), ne(issues.id, issueId)))
        .orderBy(desc(issues.updatedAt))
        .limit(CANDIDATES);
      return related(
        db,
        rows.map((row) => row.id),
      );
    },

    async forIssue(actor: Actor, issueId: IssueId): Promise<IssueRelationsView> {
      await authorize(db, actor, await issueProjectId(db, issueId), "issue.read");
      const [self] = await db
        .select({ parentId: issues.parentId })
        .from(issues)
        .where(eq(issues.id, issueId));
      const children = await db
        .select({ id: issues.id })
        .from(issues)
        .where(eq(issues.parentId, issueId));
      const rows = await db
        .select()
        .from(issueRelations)
        .where(or(eq(issueRelations.fromIssueId, issueId), eq(issueRelations.toIssueId, issueId)));
      const others = await related(db, [
        ...rows.map((row) => (row.fromIssueId === issueId ? row.toIssueId : row.fromIssueId)),
      ]);
      const { shown, hidden } = await visible(actor, others);
      const byId = new Map(shown.map((issue) => [issue.id, issue]));
      const relations: Record<RelationSide, RelatedIssue[]> = {
        blocks: [],
        blocked_by: [],
        duplicate_of: [],
        duplicated_by: [],
      };
      for (const row of rows) {
        const from = row.fromIssueId === issueId;
        const other = byId.get(from ? row.toIssueId : row.fromIssueId);
        if (other) relations[sideFor(row.kind, from)].push(other);
      }
      const subIssues = await related(
        db,
        children.map((child) => child.id),
      );
      const [parent] = self?.parentId ? await related(db, [self.parentId]) : [];
      return {
        parent: parent ?? null,
        subIssues,
        progress: progressOf(
          subIssues.map((child) => ({ category: child.status.category, estimate: child.estimate })),
        ),
        relations,
        hidden,
      };
    },

    /** Makes the issue a sub-issue of `parentId`, or a top-level issue with null. */
    async setParent(
      actor: Actor,
      childId: IssueId,
      input: z.input<typeof SetParentInput>,
    ): Promise<void> {
      const { parentId } = parseInput(SetParentInput, input);
      await db.transaction((tx) => setIssueParent(tx, ctx, actor, childId, parentId));
    },

    /**
     * Relates the issue to another. Marking it a duplicate closes the duplicate in its project's
     * `canceled` default and remembers the status it had, which removing the relation restores.
     */
    async add(actor: Actor, issueId: IssueId, input: z.input<typeof RelationInput>): Promise<void> {
      const data = parseInput(RelationInput, input);
      const { from, to, kind } = storedRelation(data.side, issueId, data.issueId);
      const self = await issueRow(db, issueId);
      const other = await issueRow(db, data.issueId);
      await authorize(db, actor, self.projectId, "issue.edit");
      await authorize(db, actor, other.projectId, "issue.read");
      const duplicate = from === issueId ? self : other;
      if (kind === "duplicates") await authorize(db, actor, duplicate.projectId, "issue.edit");
      const [existing] = await db
        .select({ toIssueId: issueRelations.toIssueId })
        .from(issueRelations)
        .where(and(eq(issueRelations.fromIssueId, from), eq(issueRelations.kind, "duplicates")));
      const problem = relationProblem({
        from,
        to,
        kind,
        fromDuplicates: existing?.toIssueId ?? null,
      });
      if (problem) throw new InvalidInputError(problem);

      const closing = kind === "duplicates" ? await issueService.get(actor, duplicate.id) : null;
      const reopenTo =
        closing && !isClosedCategory(closing.status.category) ? closing.status.id : null;
      const added = await db.transaction(async (tx) => {
        const rows = await tx
          .insert(issueRelations)
          .values({
            fromIssueId: from,
            toIssueId: to,
            kind,
            previousStatusId: reopenTo,
            createdBy: actor.kind === "user" ? actor.userId : null,
          })
          .onConflictDoNothing()
          .returning({ id: issueRelations.id });
        if (rows.length === 0) return false;
        const fromIssue = from === issueId ? self : other;
        const toIssue = from === issueId ? other : self;
        await note(tx, actor, {
          on: fromIssue,
          relation: sideFor(kind, true),
          action: "added",
          other: to,
        });
        await note(tx, actor, {
          on: toIssue,
          relation: sideFor(kind, false),
          action: "added",
          other: from,
        });
        if (kind === "blocks") await pushIfSynced(tx, to);
        return true;
      });
      if (added && closing && reopenTo) {
        const workflow = await loadWorkflow(db, closing.projectId);
        await issueService.update(actor, closing.id, {
          version: closing.version,
          status: workflow.defaults.canceled.id,
        });
      }
    },

    async remove(
      actor: Actor,
      issueId: IssueId,
      input: z.input<typeof RelationInput>,
    ): Promise<void> {
      const data = parseInput(RelationInput, input);
      const { from, to, kind } = storedRelation(data.side, issueId, data.issueId);
      const self = await issueRow(db, issueId);
      const other = await issueRow(db, data.issueId);
      await authorize(db, actor, self.projectId, "issue.edit");
      await authorize(db, actor, other.projectId, "issue.read");
      const duplicate = from === issueId ? self : other;
      if (kind === "duplicates") await authorize(db, actor, duplicate.projectId, "issue.edit");
      const removed = await db.transaction(async (tx) => {
        const [row] = await tx
          .delete(issueRelations)
          .where(and(
            eq(issueRelations.fromIssueId, from),
            eq(issueRelations.toIssueId, to),
            eq(issueRelations.kind, kind),
          ))
          .returning();
        if (!row) return null;
        const fromIssue = from === issueId ? self : other;
        const toIssue = from === issueId ? other : self;
        await note(tx, actor, {
          on: fromIssue,
          relation: sideFor(kind, true),
          action: "removed",
          other: to,
        });
        await note(tx, actor, {
          on: toIssue,
          relation: sideFor(kind, false),
          action: "removed",
          other: from,
        });
        if (kind === "blocks") await pushIfSynced(tx, to);
        return row;
      });
      if (!removed?.previousStatusId) return;
      const current = await issueService.get(actor, duplicate.id);
      if (current.status.category !== "canceled") return;
      await issueService.update(actor, duplicate.id, {
        version: current.version,
        status: removed.previousStatusId,
      });
    },
  };
}

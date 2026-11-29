import {
  type Actor,
  allows,
  type ProjectId,
  SavedViewId,
  type UserActor,
  type UserId,
  ViewName,
  ViewPage,
  viewQuery,
} from '@tail/domain';
import { and, asc, eq, isNull, max, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import { savedViews, user } from '../db/schema/index.ts';
import { authorize, requireUser, requireWriteScope, type ServiceContext } from './context.ts';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  parseInput,
} from './errors.ts';

const Query = z.string().max(4000);

export const CreateViewInput = z.strictObject({
  name: ViewName,
  page: ViewPage,
  /** The page's URL query string, like `priority=high&assignee=none`. */
  query: Query.default(''),
  /** Shown to every member of the project. Needs `view.manage_shared`. */
  shared: z.boolean().default(false),
});

export const UpdateViewInput = z.strictObject({
  name: ViewName.optional(),
  query: Query.optional(),
  shared: z.boolean().optional(),
});

export type SavedView = {
  id: SavedViewId;
  projectId: ProjectId | null;
  page: ViewPage;
  name: string;
  query: string;
  shared: boolean;
  position: number;
  owner: { id: UserId; name: string };
  /** Whether the reader may rename, update, or delete it. */
  canManage: boolean;
};

type ViewRow = typeof savedViews.$inferSelect;

function checkedQuery(query: string): string {
  const result = viewQuery(query);
  if (!result.ok) {
    throw new InvalidInputError(`These filters can't be saved. ${result.problems.join(' ')}`);
  }
  return result.query;
}

/** The views a user sees on a page: their own, and the project's shared ones. */
function visibleTo(userId: UserId, projectId: ProjectId | null, page: ViewPage): SQL | undefined {
  return and(
    projectId ? eq(savedViews.projectId, projectId) : isNull(savedViews.projectId),
    eq(savedViews.page, page),
    or(eq(savedViews.ownerId, userId), eq(savedViews.shared, true)),
  );
}

/**
 * Saved views: named filter queries for the issue list, board, or My issues. A personal view
 * needs only read access to its project; creating, changing, or deleting a shared one needs
 * `view.manage_shared`.
 */
export function viewService(ctx: ServiceContext) {
  const { db } = ctx;

  async function mayManageShared(actor: UserActor, projectId: ProjectId): Promise<boolean> {
    const { access } = await authorize(db, actor, projectId, 'issue.read');
    return allows(access, 'view.manage_shared');
  }

  async function toView(executor: Executor, me: UserActor, row: ViewRow): Promise<SavedView> {
    const [owner] = await executor
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, row.ownerId));
    const canManage =
      row.shared && row.projectId
        ? await mayManageShared(me, row.projectId)
        : row.ownerId === me.userId;
    return {
      id: row.id,
      projectId: row.projectId,
      page: row.page,
      name: row.name,
      query: row.query,
      shared: row.shared,
      position: row.position,
      owner: { id: row.ownerId, name: owner?.name ?? 'A former member' },
      canManage,
    };
  }

  /** A view the actor can see, with the check that they may change it. */
  async function load(actor: Actor, id: SavedViewId) {
    const me = requireUser(actor, 'use saved views');
    const [row] = await db
      .select()
      .from(savedViews)
      .where(eq(savedViews.id, parseInput(SavedViewId, id)));
    if (!row || (!row.shared && row.ownerId !== me.userId)) {
      throw new NotFoundError('View not found.');
    }
    if (row.projectId) await authorize(db, me, row.projectId, 'issue.read');
    return { me, row };
  }

  async function assertManage(me: UserActor, row: ViewRow, shared: boolean): Promise<void> {
    requireWriteScope(me, 'change saved views');
    const needsShared = row.shared || shared;
    if (needsShared && row.projectId && !(await mayManageShared(me, row.projectId))) {
      throw new ForbiddenError('You may not manage shared views in this project.');
    }
    if (!needsShared && row.ownerId !== me.userId) {
      throw new NotFoundError('View not found.');
    }
  }

  async function assertNameFree(
    executor: Executor,
    me: UserActor,
    scope: { projectId: ProjectId | null; page: ViewPage },
    name: string,
    except?: SavedViewId,
  ): Promise<void> {
    const rows = await executor
      .select({ id: savedViews.id, name: savedViews.name })
      .from(savedViews)
      .where(visibleTo(me.userId, scope.projectId, scope.page));
    const lower = name.toLowerCase();
    if (rows.some((r) => r.id !== except && r.name.toLowerCase() === lower)) {
      throw new ConflictError(`There is already a view called "${name}" on this page.`);
    }
  }

  return {
    /** The views the actor sees on a page, theirs and shared ones, in order. */
    async list(
      actor: Actor,
      scope: { projectId: ProjectId | null; page: ViewPage },
    ): Promise<SavedView[]> {
      const me = requireUser(actor, 'use saved views');
      const page = parseInput(ViewPage, scope.page);
      if (scope.projectId) await authorize(db, me, scope.projectId, 'issue.read');
      else if (page !== 'my-issues')
        throw new InvalidInputError('Only My issues has views without a project.');
      const rows = await db
        .select()
        .from(savedViews)
        .where(visibleTo(me.userId, scope.projectId, page))
        .orderBy(asc(savedViews.position), asc(savedViews.id));
      return Promise.all(rows.map((row) => toView(db, me, row)));
    },

    async get(actor: Actor, id: SavedViewId): Promise<SavedView> {
      const { me, row } = await load(actor, id);
      return toView(db, me, row);
    },

    /** Saves a view in a project, or with a null project, a My issues view. */
    async create(
      actor: Actor,
      projectId: ProjectId | null,
      input: z.input<typeof CreateViewInput>,
    ): Promise<SavedView> {
      const me = requireUser(actor, 'save views');
      requireWriteScope(me, 'save views');
      const data = parseInput(CreateViewInput, input);
      if ((data.page === 'my-issues') !== (projectId === null)) {
        throw new InvalidInputError(
          'A My issues view has no project; a list or board view belongs to one.',
        );
      }
      if (data.shared && projectId === null) {
        throw new InvalidInputError('Only a project view can be shared.');
      }
      if (projectId) {
        const shareable = await mayManageShared(me, projectId);
        if (data.shared && !shareable) {
          throw new ForbiddenError('You may not manage shared views in this project.');
        }
      }
      const query = checkedQuery(data.query);
      const row = await db.transaction(async (tx) => {
        await assertNameFree(tx, me, { projectId, page: data.page }, data.name);
        const [last] = await tx
          .select({ position: max(savedViews.position) })
          .from(savedViews)
          .where(visibleTo(me.userId, projectId, data.page));
        const [created] = await tx
          .insert(savedViews)
          .values({
            projectId,
            ownerId: me.userId,
            shared: data.shared,
            page: data.page,
            name: data.name,
            query,
            position: (last?.position ?? -1) + 1,
          })
          .returning();
        if (!created) throw new Error('Inserting the view returned no row.');
        return created;
      });
      return toView(db, me, row);
    },

    /** Renames a view, replaces its filters, or shares or unshares it. */
    async update(
      actor: Actor,
      id: SavedViewId,
      input: z.input<typeof UpdateViewInput>,
    ): Promise<SavedView> {
      const { me, row } = await load(actor, id);
      const data = parseInput(UpdateViewInput, input);
      await assertManage(me, row, data.shared ?? row.shared);
      if (data.shared && !row.projectId) {
        throw new InvalidInputError('Only a project view can be shared.');
      }
      const query = data.query === undefined ? undefined : checkedQuery(data.query);
      const updated = await db.transaction(async (tx) => {
        if (data.name !== undefined) {
          await assertNameFree(tx, me, row, data.name, row.id);
        }
        const [next] = await tx
          .update(savedViews)
          .set({
            ...(data.name !== undefined && { name: data.name }),
            ...(query !== undefined && { query }),
            ...(data.shared !== undefined && { shared: data.shared }),
          })
          .where(eq(savedViews.id, row.id))
          .returning();
        if (!next) throw new NotFoundError('View not found.');
        return next;
      });
      return toView(db, me, updated);
    },

    async remove(actor: Actor, id: SavedViewId): Promise<void> {
      const { me, row } = await load(actor, id);
      await assertManage(me, row, row.shared);
      await db.delete(savedViews).where(eq(savedViews.id, row.id));
    },
  };
}

export type ViewService = ReturnType<typeof viewService>;

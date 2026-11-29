import {
  type Actor,
  effectiveRole,
  type ProjectId,
  ProjectKey,
  type ProjectRole,
} from '@tail/domain';
import { and, asc, count, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { issues, memberships, projects } from '../db/schema/index.ts';
import {
  authorize,
  type ProjectRow,
  requireUser,
  requireWriteScope,
  type ServiceContext,
} from './context.ts';
import { ConflictError, isUniqueViolation, NotFoundError, parseInput } from './errors.ts';
import { seedStatuses } from './statuses.ts';

export const CreateProjectInput = z.object({
  key: z.string().trim().toUpperCase().pipe(ProjectKey),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).default(''),
});

export const UpdateProjectInput = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(2000).optional(),
});

export const ListProjectsInput = z.object({ includeArchived: z.boolean().default(false) });

export type ProjectView = {
  id: ProjectId;
  key: ProjectKey;
  name: string;
  description: string;
  role: ProjectRole | null;
  createdAt: Date;
  archivedAt: Date | null;
};

function view(row: ProjectRow, role: ProjectRole | null): ProjectView {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    role,
    createdAt: row.createdAt,
    archivedAt: row.archivedAt,
  };
}

export function projectService(ctx: ServiceContext) {
  const { db } = ctx;

  async function list(
    actor: Actor,
    input: z.input<typeof ListProjectsInput> = {},
  ): Promise<ProjectView[]> {
    const user = requireUser(actor, 'list projects');
    const { includeArchived } = parseInput(ListProjectsInput, input);
    const archived: SQL | undefined = includeArchived ? undefined : isNull(projects.archivedAt);
    const rows = await db
      .select({ project: projects, role: memberships.role })
      .from(projects)
      .leftJoin(
        memberships,
        and(eq(memberships.projectId, projects.id), eq(memberships.userId, user.userId)),
      )
      .where(archived)
      .orderBy(asc(projects.name));
    return rows.flatMap(({ project, role }) => {
      const effective = effectiveRole(user.instanceRole, role);
      return effective ? [view(project, effective)] : [];
    });
  }

  async function getByKey(actor: Actor, key: string): Promise<ProjectView> {
    const parsed = ProjectKey.safeParse(key.toUpperCase());
    if (!parsed.success) throw new NotFoundError('Project not found.');
    const [row] = await db.select().from(projects).where(eq(projects.key, parsed.data));
    if (!row) throw new NotFoundError('Project not found.');
    const { access } = await authorize(db, actor, row.id, 'issue.read');
    return view(row, access.kind === 'role' ? access.role : null);
  }

  return {
    async create(actor: Actor, input: z.input<typeof CreateProjectInput>): Promise<ProjectView> {
      const user = requireUser(actor, 'create a project');
      requireWriteScope(user, 'create a project');
      const data = parseInput(CreateProjectInput, input);
      try {
        return await db.transaction(async (tx) => {
          const [row] = await tx.insert(projects).values(data).returning();
          if (!row) throw new Error('Inserting the project returned no row.');
          await tx
            .insert(memberships)
            .values({ projectId: row.id, userId: user.userId, role: 'owner' });
          await seedStatuses(tx, row.id);
          return view(row, 'owner');
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(`A project with the key ${data.key} already exists.`, {
            cause: error,
          });
        }
        throw error;
      }
    },

    list,

    /** How many open issues each listed project holds, by project id. */
    async openIssueCounts(actor: Actor): Promise<Record<ProjectId, number>> {
      const visible = await list(actor);
      const counts = Object.fromEntries(visible.map((p) => [p.id, 0])) as Record<ProjectId, number>;
      if (visible.length === 0) return counts;
      const rows = await db
        .select({ projectId: issues.projectId, n: count() })
        .from(issues)
        .where(
          and(
            inArray(
              issues.projectId,
              visible.map((p) => p.id),
            ),
            isNull(issues.closedAt),
          ),
        )
        .groupBy(issues.projectId);
      for (const row of rows) counts[row.projectId] = row.n;
      return counts;
    },

    getByKey,

    async get(actor: Actor, projectId: ProjectId): Promise<ProjectView> {
      const { project, access } = await authorize(db, actor, projectId, 'issue.read');
      return view(project, access.kind === 'role' ? access.role : null);
    },

    async update(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof UpdateProjectInput>,
    ): Promise<ProjectView> {
      const { access } = await authorize(db, actor, projectId, 'project.manage');
      const data = parseInput(UpdateProjectInput, input);
      const [row] = await db
        .update(projects)
        .set(data)
        .where(eq(projects.id, projectId))
        .returning();
      if (!row) throw new NotFoundError('Project not found.');
      return view(row, access.kind === 'role' ? access.role : null);
    },

    async archive(actor: Actor, projectId: ProjectId): Promise<ProjectView> {
      const { project, access } = await authorize(db, actor, projectId, 'project.manage');
      const role = access.kind === 'role' ? access.role : null;
      if (project.archivedAt) return view(project, role);
      const [row] = await db
        .update(projects)
        .set({ archivedAt: new Date() })
        .where(eq(projects.id, projectId))
        .returning();
      if (!row) throw new NotFoundError('Project not found.');
      return view(row, role);
    },
  };
}

export type ProjectService = ReturnType<typeof projectService>;

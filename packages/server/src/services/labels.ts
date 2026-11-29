import type { Actor, LabelId, ProjectId } from '@tail/domain';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import { labels } from '../db/schema/index.ts';
import { authorize, type ServiceContext } from './context.ts';
import {
  ConflictError,
  InvalidInputError,
  isUniqueViolation,
  NotFoundError,
  parseInput,
} from './errors.ts';

const LabelName = z.string().trim().min(1).max(50);
const LabelColor = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'must be a hex color like #6e56cf')
  .transform((c) => c.toLowerCase());

export const CreateLabelInput = z.object({ name: LabelName, color: LabelColor.default('#8b8d98') });
export const UpdateLabelInput = z.object({
  name: LabelName.optional(),
  color: LabelColor.optional(),
});

export type LabelView = { id: LabelId; name: string; color: string };

const columns = { id: labels.id, name: labels.name, color: labels.color };

export async function labelsInProject(
  db: Executor,
  projectId: ProjectId,
  ids: readonly LabelId[],
): Promise<LabelView[]> {
  if (ids.length === 0) return [];
  const unique = [...new Set(ids)];
  const rows = await db
    .select(columns)
    .from(labels)
    .where(and(eq(labels.projectId, projectId), inArray(labels.id, unique)));
  if (rows.length !== unique.length) {
    throw new InvalidInputError('One or more labels do not exist in this project.');
  }
  return rows;
}

function duplicateName(name: string, cause: unknown): ConflictError {
  return new ConflictError(`A label named "${name}" already exists in this project.`, { cause });
}

export function labelService(ctx: ServiceContext) {
  const { db } = ctx;

  return {
    async list(actor: Actor, projectId: ProjectId): Promise<LabelView[]> {
      await authorize(db, actor, projectId, 'issue.read');
      return db
        .select(columns)
        .from(labels)
        .where(eq(labels.projectId, projectId))
        .orderBy(asc(labels.name));
    },

    async create(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof CreateLabelInput>,
    ): Promise<LabelView> {
      await authorize(db, actor, projectId, 'label.manage');
      const data = parseInput(CreateLabelInput, input);
      try {
        const [row] = await db
          .insert(labels)
          .values({ projectId, ...data })
          .returning(columns);
        if (!row) throw new Error('Inserting the label returned no row.');
        return row;
      } catch (error) {
        if (isUniqueViolation(error)) throw duplicateName(data.name, error);
        throw error;
      }
    },

    /** Returns the labels with these names, creating the missing ones. Used by sync. */
    async ensure(
      actor: Actor,
      projectId: ProjectId,
      names: readonly string[],
    ): Promise<LabelView[]> {
      await authorize(db, actor, projectId, 'label.manage');
      const wanted = parseInput(z.array(LabelName), names);
      if (wanted.length === 0) return [];
      await db
        .insert(labels)
        .values(wanted.map((name) => ({ projectId, name, color: '#8b8d98' })))
        .onConflictDoNothing();
      return db
        .select(columns)
        .from(labels)
        .where(and(eq(labels.projectId, projectId), inArray(labels.name, wanted)))
        .orderBy(asc(labels.name));
    },

    async update(
      actor: Actor,
      projectId: ProjectId,
      labelId: LabelId,
      input: z.input<typeof UpdateLabelInput>,
    ): Promise<LabelView> {
      await authorize(db, actor, projectId, 'label.manage');
      const data = parseInput(UpdateLabelInput, input);
      try {
        const [row] = await db
          .update(labels)
          .set(data)
          .where(and(eq(labels.id, labelId), eq(labels.projectId, projectId)))
          .returning(columns);
        if (!row) throw new NotFoundError('Label not found.');
        return row;
      } catch (error) {
        if (isUniqueViolation(error)) throw duplicateName(data.name ?? '', error);
        throw error;
      }
    },

    async remove(actor: Actor, projectId: ProjectId, labelId: LabelId): Promise<void> {
      await authorize(db, actor, projectId, 'label.manage');
      const deleted = await db
        .delete(labels)
        .where(and(eq(labels.id, labelId), eq(labels.projectId, projectId)))
        .returning({ id: labels.id });
      if (deleted.length === 0) throw new NotFoundError('Label not found.');
    },
  };
}

export type LabelService = ReturnType<typeof labelService>;

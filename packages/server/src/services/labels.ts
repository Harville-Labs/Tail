import {
  type Actor,
  LabelColor,
  LabelDescription,
  LabelFields,
  type LabelId,
  LabelName,
  type ProjectId,
} from '@tail/domain';
import { and, asc, count, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Transaction } from '../db/client.ts';
import { integrations, labelLinks, labels } from '../db/schema/index.ts';
import type { Jobs } from '../jobs/index.ts';
import { authorize, type ServiceContext } from './context.ts';
import {
  ConflictError,
  InvalidInputError,
  isUniqueViolation,
  NotFoundError,
  parseInput,
} from './errors.ts';

export const CreateLabelInput = z.object({
  name: LabelName,
  color: LabelColor.default('#8b8d98'),
  description: LabelDescription.default(''),
});
export const UpdateLabelInput = z.object({
  name: LabelName.optional(),
  color: LabelColor.optional(),
  description: LabelDescription.optional(),
});

/** A label as an issue shows it. */
export type LabelRef = { id: LabelId; name: string; color: string };
export type LabelView = LabelRef & { description: string };

const refColumns = { id: labels.id, name: labels.name, color: labels.color };
const columns = { ...refColumns, description: labels.description };

export async function labelsInProject(
  db: Executor,
  projectId: ProjectId,
  ids: readonly LabelId[],
): Promise<LabelRef[]> {
  if (ids.length === 0) return [];
  const unique = [...new Set(ids)];
  const rows = await db
    .select(refColumns)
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

/**
 * Queues a merge of the label with every repository the project syncs. A change sync made is
 * not sent back to the repository it came from, only to the others.
 */
async function readOnlyMessage(
  tx: Transaction,
  link: typeof labelLinks.$inferSelect,
): Promise<string> {
  const { name } = LabelFields.parse(link.baseSnapshot);
  const [row] = await tx
    .select({ repo: integrations.repo })
    .from(integrations)
    .where(eq(integrations.id, link.integrationId));
  return `"${name}" is a group label in ${row?.repo ?? 'a synced repository'}, and only the group that owns it can delete it. Tail would bring it back at the next sync. Delete it in the group's labels on GitLab, and Tail deletes its copy.`;
}

async function pushIfSynced(
  tx: Transaction,
  jobs: Pick<Jobs, 'enqueue'>,
  actor: Actor,
  projectId: ProjectId,
  labelId: LabelId,
): Promise<void> {
  const [synced] = await tx
    .select({ n: count() })
    .from(integrations)
    .where(
      and(
        eq(integrations.projectId, projectId),
        eq(integrations.status, 'active'),
        actor.kind === 'sync' ? ne(integrations.id, actor.integrationId) : undefined,
      ),
    );
  if ((synced?.n ?? 0) > 0) await jobs.enqueue('sync.push-label', { labelId }, { tx });
}

export function labelService(ctx: ServiceContext) {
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
      return save(data.name, () =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .insert(labels)
            .values({ projectId, ...data })
            .returning(columns);
          if (!row) throw new Error('Inserting the label returned no row.');
          await pushIfSynced(tx, jobs, actor, projectId, row.id);
          return row;
        }),
      );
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
      return save(data.name, () =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .update(labels)
            .set(data)
            .where(and(eq(labels.id, labelId), eq(labels.projectId, projectId)))
            .returning(columns);
          if (!row) throw new NotFoundError('Label not found.');
          await pushIfSynced(tx, jobs, actor, projectId, row.id);
          return row;
        }),
      );
    },

    /**
     * Deletes a label, and queues the deletion of its copy in every repository that can change
     * it. People can't delete a label a repository only reads, like a GitLab group label: sync
     * would bring it back, and the next issue merges would take it off the provider's issues.
     */
    async remove(actor: Actor, projectId: ProjectId, labelId: LabelId): Promise<void> {
      await authorize(db, actor, projectId, 'label.manage');
      await db.transaction(async (tx) => {
        const links = await tx.select().from(labelLinks).where(eq(labelLinks.labelId, labelId));
        const readOnly = links.find((link) => link.readOnly);
        if (readOnly && actor.kind !== 'sync') {
          throw new ConflictError(await readOnlyMessage(tx, readOnly));
        }
        const deleted = await tx
          .delete(labels)
          .where(and(eq(labels.id, labelId), eq(labels.projectId, projectId)))
          .returning({ id: labels.id });
        if (deleted.length === 0) throw new NotFoundError('Label not found.');
        for (const link of links.filter((row) => !row.readOnly)) {
          const { name } = LabelFields.parse(link.baseSnapshot);
          await jobs.enqueue(
            'sync.delete-label',
            { integrationId: link.integrationId, externalId: link.externalId, name },
            { tx },
          );
        }
      });
    },
  };
}

export type LabelService = ReturnType<typeof labelService>;

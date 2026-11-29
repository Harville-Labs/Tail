import {
  type Actor,
  IssuePriority,
  type IssueTemplate,
  IssueType,
  LabelId,
  type ProjectId,
  TemplateBody,
  type TemplateDefaults,
  TemplateDescription,
  TemplateId,
  TemplateName,
  TitlePrefix,
} from '@tail/domain';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import { issueTemplates, labels } from '../db/schema/index.ts';
import { authorize, type ServiceContext } from './context.ts';
import {
  ConflictError,
  InvalidInputError,
  isUniqueViolation,
  NotFoundError,
  parseInput,
} from './errors.ts';
import { labelsInProject } from './labels.ts';
import { findStatus, loadStatuses, StatusInput } from './statuses.ts';

const fields = {
  name: TemplateName,
  description: TemplateDescription,
  titlePrefix: TitlePrefix,
  body: TemplateBody,
  type: IssueType.nullable(),
  priority: IssuePriority.nullable(),
  labelIds: z.array(LabelId).max(50),
  /** A status id or name; null leaves new issues in the triage default. */
  status: StatusInput.nullable(),
};

export const CreateTemplateInput = z.object({
  name: fields.name,
  description: fields.description.default(''),
  titlePrefix: fields.titlePrefix.default(''),
  body: fields.body.default(''),
  type: fields.type.default(null),
  priority: fields.priority.default(null),
  labelIds: fields.labelIds.default([]),
  status: fields.status.default(null),
});
export const UpdateTemplateInput = z.object({
  name: fields.name.optional(),
  description: fields.description.optional(),
  titlePrefix: fields.titlePrefix.optional(),
  body: fields.body.optional(),
  type: fields.type.optional(),
  priority: fields.priority.optional(),
  labelIds: fields.labelIds.optional(),
  status: fields.status.optional(),
  archived: z.boolean().optional(),
});
export const ReorderTemplatesInput = z.object({
  ids: z
    .array(TemplateId)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, 'must not repeat a template'),
});

export type TemplateView = IssueTemplate;

const columns = {
  id: issueTemplates.id,
  name: issueTemplates.name,
  description: issueTemplates.description,
  titlePrefix: issueTemplates.titlePrefix,
  body: issueTemplates.body,
  type: issueTemplates.type,
  priority: issueTemplates.priority,
  labelIds: issueTemplates.labelIds,
  statusId: issueTemplates.statusId,
  position: issueTemplates.position,
  archived: issueTemplates.archived,
};

function duplicateName(name: string, cause: unknown): ConflictError {
  return new ConflictError(`A template named "${name}" already exists in this project.`, { cause });
}

async function templateProject(db: Executor, templateId: TemplateId): Promise<ProjectId> {
  const [row] = await db
    .select({ projectId: issueTemplates.projectId })
    .from(issueTemplates)
    .where(eq(issueTemplates.id, templateId));
  if (!row) throw new NotFoundError('Template not found.');
  return row.projectId;
}

/** Checks the labels and status a template names belong to the project. */
async function resolveDefaults(
  db: Executor,
  projectId: ProjectId,
  input: { labelIds?: LabelId[] | undefined; status?: string | null | undefined },
) {
  const out: { labelIds?: LabelId[]; statusId?: IssueTemplate['statusId'] } = {};
  if (input.labelIds !== undefined) {
    out.labelIds = (await labelsInProject(db, projectId, input.labelIds)).map((l) => l.id);
  }
  if (input.status !== undefined) {
    out.statusId =
      input.status === null ? null : findStatus(await loadStatuses(db, projectId), input.status).id;
  }
  return out;
}

/**
 * The defaults a new issue takes from a template of its project. Labels deleted since the
 * template was saved are left out. An archived template can't be used.
 */
export async function templateDefaults(
  db: Executor,
  projectId: ProjectId,
  templateId: TemplateId,
): Promise<TemplateDefaults> {
  const [row] = await db
    .select(columns)
    .from(issueTemplates)
    .where(and(eq(issueTemplates.id, templateId), eq(issueTemplates.projectId, projectId)));
  if (!row) throw new InvalidInputError('No such template in this project.');
  if (row.archived) throw new InvalidInputError(`The template "${row.name}" is archived.`);
  const live =
    row.labelIds.length === 0
      ? []
      : await db
          .select({ id: labels.id })
          .from(labels)
          .where(and(eq(labels.projectId, projectId), inArray(labels.id, row.labelIds)));
  const kept = new Set(live.map((l) => l.id));
  return { ...row, labelIds: row.labelIds.filter((id) => kept.has(id)) };
}

/** Adds a template at the end of the project's order. The caller has authorized. */
export async function insertTemplate(
  executor: Executor,
  projectId: ProjectId,
  data: Omit<z.output<typeof CreateTemplateInput>, 'status'> & {
    statusId: IssueTemplate['statusId'];
  },
): Promise<TemplateView> {
  const [last] = await executor
    .select({ position: max(issueTemplates.position) })
    .from(issueTemplates)
    .where(eq(issueTemplates.projectId, projectId));
  try {
    const [row] = await executor
      .insert(issueTemplates)
      .values({ projectId, ...data, position: (last?.position ?? -1) + 1 })
      .returning(columns);
    if (!row) throw new Error('Inserting the template returned no row.');
    return row;
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateName(data.name, error);
    throw error;
  }
}

export function templateService(ctx: ServiceContext) {
  const { db } = ctx;

  async function listIn(executor: Executor, projectId: ProjectId): Promise<TemplateView[]> {
    return executor
      .select(columns)
      .from(issueTemplates)
      .where(eq(issueTemplates.projectId, projectId))
      .orderBy(asc(issueTemplates.position), asc(issueTemplates.id));
  }

  return {
    /** The project's templates in order; archived ones only when asked for. */
    async list(
      actor: Actor,
      projectId: ProjectId,
      options: { archived?: boolean } = {},
    ): Promise<TemplateView[]> {
      await authorize(db, actor, projectId, 'issue.read');
      const all = await listIn(db, projectId);
      return options.archived ? all : all.filter((t) => !t.archived);
    },

    async get(actor: Actor, templateId: TemplateId): Promise<TemplateView> {
      const projectId = await templateProject(db, templateId);
      await authorize(db, actor, projectId, 'issue.read');
      const [row] = await db
        .select(columns)
        .from(issueTemplates)
        .where(eq(issueTemplates.id, templateId));
      if (!row) throw new NotFoundError('Template not found.');
      return row;
    },

    /** An active template by name, ignoring case, for callers that name templates. */
    async findByName(actor: Actor, projectId: ProjectId, name: string): Promise<TemplateView> {
      await authorize(db, actor, projectId, 'issue.read');
      const [row] = await db
        .select(columns)
        .from(issueTemplates)
        .where(
          and(
            eq(issueTemplates.projectId, projectId),
            eq(issueTemplates.archived, false),
            sql`lower(${issueTemplates.name}) = lower(${name.trim()})`,
          ),
        );
      if (!row) {
        const names = (await listIn(db, projectId)).filter((t) => !t.archived).map((t) => t.name);
        throw new InvalidInputError(
          names.length > 0
            ? `No template "${name}" in this project. Templates: ${names.join(', ')}.`
            : 'This project has no issue templates.',
        );
      }
      return row;
    },

    async create(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof CreateTemplateInput>,
    ): Promise<TemplateView> {
      await authorize(db, actor, projectId, 'template.manage');
      const { status, ...data } = parseInput(CreateTemplateInput, input);
      const resolved = await resolveDefaults(db, projectId, { labelIds: data.labelIds, status });
      return insertTemplate(db, projectId, {
        ...data,
        ...resolved,
        statusId: resolved.statusId ?? null,
      });
    },

    async update(
      actor: Actor,
      templateId: TemplateId,
      input: z.input<typeof UpdateTemplateInput>,
    ): Promise<TemplateView> {
      const projectId = await templateProject(db, templateId);
      await authorize(db, actor, projectId, 'template.manage');
      const { status, labelIds, ...data } = parseInput(UpdateTemplateInput, input);
      const resolved = await resolveDefaults(db, projectId, { labelIds, status });
      try {
        const [row] = await db
          .update(issueTemplates)
          .set({ ...data, ...resolved })
          .where(eq(issueTemplates.id, templateId))
          .returning(columns);
        if (!row) throw new NotFoundError('Template not found.');
        return row;
      } catch (error) {
        if (isUniqueViolation(error)) throw duplicateName(data.name ?? '', error);
        throw error;
      }
    },

    /**
     * Puts the listed templates first, in the order given; the rest keep their order after them.
     * The settings page sends the active templates, so archived ones stay at the end.
     */
    async reorder(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ReorderTemplatesInput>,
    ): Promise<TemplateView[]> {
      await authorize(db, actor, projectId, 'template.manage');
      const { ids } = parseInput(ReorderTemplatesInput, input);
      return db.transaction(async (tx) => {
        const all = await listIn(tx, projectId);
        const byId = new Map(all.map((t) => [t.id, t]));
        if (ids.some((id) => !byId.has(id))) {
          throw new InvalidInputError('One or more templates are not in this project.');
        }
        const listed = new Set(ids);
        const ordered = [...ids.map((id) => byId.get(id)), ...all.filter((t) => !listed.has(t.id))];
        for (const [position, template] of ordered.entries()) {
          if (!template || template.position === position) continue;
          await tx
            .update(issueTemplates)
            .set({ position })
            .where(eq(issueTemplates.id, template.id));
        }
        return listIn(tx, projectId);
      });
    },

    /** Deletes a template. Issues made from it keep their fields and lose the link. */
    async remove(actor: Actor, templateId: TemplateId): Promise<void> {
      const projectId = await templateProject(db, templateId);
      await authorize(db, actor, projectId, 'template.manage');
      await db.delete(issueTemplates).where(eq(issueTemplates.id, templateId));
    },
  };
}

export type TemplateService = ReturnType<typeof templateService>;

import { type Actor, IntegrationId, type LabelId, type ProjectId } from '@tail/domain';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from '../db/client.ts';
import { integrations, issueTemplates, labels } from '../db/schema/index.ts';
import { parseTemplateFile, type RepositoryTemplate } from '../providers/issue-template-files.ts';
import { ProviderError, type ProviderKind } from '../providers/types.ts';
import { authorize, type ServiceContext } from './context.ts';
import { InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { connectionFor } from './integrations.ts';
import { labelService } from './labels.ts';
import { insertTemplate, type TemplateView } from './templates.ts';

export const ImportTemplatesInput = z.object({
  integrationId: IntegrationId,
  paths: z.array(z.string().min(1).max(512)).min(1).max(50),
  createMissingLabels: z.boolean().default(false),
});

export type ImportableTemplate = RepositoryTemplate & {
  /** A template with this name is already in the project, so importing skips it. */
  exists: boolean;
  /** Labels the template names that the project doesn't have. */
  missingLabels: string[];
};

export type TemplateSource = {
  integrationId: IntegrationId;
  provider: ProviderKind;
  repo: string;
  templates: ImportableTemplate[];
  /** Files that look like templates but could not be read. */
  problems: { path: string; message: string }[];
  /** Why the repository could not be read at all, such as a missing permission. */
  error: string | null;
};

export type TemplateImport = {
  imported: TemplateView[];
  skipped: { path: string; reason: string }[];
  createdLabels: string[];
  /** Labels left off because the project has none by that name and creating them was not asked. */
  droppedLabels: string[];
};

const lower = (name: string) => name.toLowerCase();

async function projectLabels(db: Executor, projectId: ProjectId): Promise<Map<string, LabelId>> {
  const rows = await db
    .select({ id: labels.id, name: labels.name })
    .from(labels)
    .where(eq(labels.projectId, projectId));
  return new Map(rows.map((l) => [lower(l.name), l.id]));
}

async function templateNames(db: Executor, projectId: ProjectId): Promise<Set<string>> {
  const rows = await db
    .select({ name: issueTemplates.name })
    .from(issueTemplates)
    .where(eq(issueTemplates.projectId, projectId));
  return new Set(rows.map((t) => lower(t.name)));
}

/** Reads issue templates from a project's connected repositories and saves the chosen ones. */
export function templateImportService(ctx: ServiceContext) {
  const { db } = ctx;

  async function read(integration: typeof integrations.$inferSelect) {
    const provider = ctx.providers.get(integration.provider);
    const files = await provider.listIssueTemplateFiles({
      connection: connectionFor(ctx.secrets, integration),
    });
    return files.map(parseTemplateFile);
  }

  return {
    /** Every connected repository with the templates it holds, or why it could not be read. */
    async sources(actor: Actor, projectId: ProjectId): Promise<TemplateSource[]> {
      await authorize(db, actor, projectId, 'template.manage');
      const rows = await db
        .select()
        .from(integrations)
        .where(eq(integrations.projectId, projectId))
        .orderBy(integrations.repo);
      const [known, names] = await Promise.all([
        projectLabels(db, projectId),
        templateNames(db, projectId),
      ]);
      return Promise.all(
        rows.map(async (integration): Promise<TemplateSource> => {
          const source = {
            integrationId: integration.id,
            provider: integration.provider,
            repo: integration.repo,
          };
          try {
            const results = await read(integration);
            return {
              ...source,
              templates: results.flatMap((r) =>
                r.ok
                  ? [
                      {
                        ...r.template,
                        exists: names.has(lower(r.template.name)),
                        missingLabels: r.template.labels.filter((n) => !known.has(lower(n))),
                      },
                    ]
                  : [],
              ),
              problems: results.flatMap((r) =>
                r.ok ? [] : [{ path: r.path, message: r.message }],
              ),
              error: null,
            };
          } catch (error) {
            if (!(error instanceof ProviderError)) throw error;
            return { ...source, templates: [], problems: [], error: error.message };
          }
        }),
      );
    },

    /**
     * Saves the templates at `paths` in one repository. Labels map to the project's by name,
     * ignoring case; missing ones are created only with `createMissingLabels`. A template whose
     * name the project already has is skipped.
     */
    async import(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ImportTemplatesInput>,
    ): Promise<TemplateImport> {
      await authorize(db, actor, projectId, 'template.manage');
      const data = parseInput(ImportTemplatesInput, input);
      const [integration] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.id, data.integrationId), eq(integrations.projectId, projectId)));
      if (!integration) throw new NotFoundError('Repository not found in this project.');
      let results: ReturnType<typeof parseTemplateFile>[];
      try {
        results = await read(integration);
      } catch (error) {
        if (error instanceof ProviderError) throw new InvalidInputError(error.message);
        throw error;
      }
      const wanted = new Set(data.paths);
      const skipped: TemplateImport['skipped'] = [];
      const chosen: RepositoryTemplate[] = [];
      const names = await templateNames(db, projectId);
      for (const path of wanted) {
        const result = results.find((r) => (r.ok ? r.template.path : r.path) === path);
        if (!result) skipped.push({ path, reason: 'The repository no longer has this file.' });
        else if (!result.ok) skipped.push({ path, reason: result.message });
        else if (names.has(lower(result.template.name))) {
          skipped.push({ path, reason: `A template named "${result.template.name}" exists.` });
        } else {
          names.add(lower(result.template.name));
          chosen.push(result.template);
        }
      }

      let known = await projectLabels(db, projectId);
      const missing = [
        ...new Map(
          chosen
            .flatMap((t) => t.labels)
            .filter((n) => !known.has(lower(n)))
            .map((n) => [lower(n), n]),
        ).values(),
      ];
      const createdLabels = data.createMissingLabels ? missing : [];
      if (createdLabels.length > 0) {
        await labelService(ctx).ensure(actor, projectId, createdLabels);
        known = await projectLabels(db, projectId);
      }

      const imported = await db.transaction(async (tx) => {
        const saved: TemplateView[] = [];
        for (const template of chosen) {
          const labelIds = [...new Set(template.labels.flatMap((n) => known.get(lower(n)) ?? []))];
          saved.push(
            await insertTemplate(tx, projectId, {
              name: template.name,
              description: template.description,
              titlePrefix: template.titlePrefix,
              body: template.body,
              type: null,
              priority: null,
              labelIds,
              statusId: null,
            }),
          );
        }
        return saved;
      });
      return {
        imported,
        skipped,
        createdLabels,
        droppedLabels: data.createMissingLabels ? [] : missing,
      };
    },
  };
}

export type TemplateImportService = ReturnType<typeof templateImportService>;

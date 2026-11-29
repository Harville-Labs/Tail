import { type Actor, setupDue } from '@tail/domain';
import { count, eq } from 'drizzle-orm';
import { z } from 'zod';
import { integrations, projects, setupDismissals } from '../db/schema/index.ts';
import { requireAdmin, type ServiceContext } from './context.ts';
import { parseInput, ServiceError } from './errors.ts';
import type { GitHubAppService } from './github-app.ts';
import type { IntegrationService } from './integrations.ts';
import type { ProjectService, ProjectView } from './projects.ts';

const Repos = z.array(z.string().min(1)).default([]);

export const FinishSetupInput = z.object({
  name: z.string(),
  key: z.string(),
  connect: z
    .discriminatedUnion('provider', [
      z.object({
        provider: z.literal('github'),
        installationId: z.number().int().positive(),
        repos: Repos,
      }),
      z.object({
        provider: z.literal('gitlab'),
        baseUrl: z.string().optional(),
        token: z.string(),
        repos: Repos,
      }),
    ])
    .nullable()
    .default(null),
});

/** First-run setup: whether to send an admin to it, skipping it, and its last step. */
export function setupService(
  ctx: ServiceContext,
  deps: { projects: ProjectService; integrations: IntegrationService; githubApp: GitHubAppService },
) {
  const { db } = ctx;
  return {
    /** Whether `/projects` should send this person to first-run setup. */
    async due(actor: Actor): Promise<boolean> {
      if (actor.kind !== 'user' || actor.instanceRole !== 'admin') return false;
      const [[projectCount], [integrationCount], [dismissal]] = await Promise.all([
        db.select({ n: count() }).from(projects),
        db.select({ n: count() }).from(integrations),
        db
          .select({ userId: setupDismissals.userId })
          .from(setupDismissals)
          .where(eq(setupDismissals.userId, actor.userId)),
      ]);
      return setupDue({
        instanceRole: actor.instanceRole,
        projects: projectCount?.n ?? 0,
        integrations: integrationCount?.n ?? 0,
        dismissed: Boolean(dismissal),
      });
    },

    /** Stops sending this admin to setup. They can still open it from the admin page. */
    async dismiss(actor: Actor): Promise<void> {
      const admin = requireAdmin(actor, 'skip setup');
      await db.insert(setupDismissals).values({ userId: admin.userId }).onConflictDoNothing();
    },

    /**
     * Creates the first project and connects the chosen repositories to it. The project is
     * kept when connecting fails, so the error can be fixed from its integrations page.
     */
    async finish(
      actor: Actor,
      input: z.input<typeof FinishSetupInput>,
    ): Promise<{ project: ProjectView; connectError: string | null }> {
      requireAdmin(actor, 'set up Tail');
      const data = parseInput(FinishSetupInput, input);
      const project = await deps.projects.create(actor, { name: data.name, key: data.key });
      const connect = data.connect;
      if (!connect || connect.repos.length === 0) return { project, connectError: null };
      try {
        if (connect.provider === 'github') {
          await deps.githubApp.connect(actor, project.id, {
            installationId: connect.installationId,
            repos: connect.repos,
          });
        } else {
          for (const repo of connect.repos) {
            const { integration } = await deps.integrations.create(actor, project.id, {
              provider: 'gitlab',
              repo,
              token: connect.token,
              ...(connect.baseUrl && { baseUrl: connect.baseUrl }),
            });
            await deps.integrations.ensureWebhook(actor, integration.id);
          }
        }
      } catch (error) {
        if (!(error instanceof ServiceError)) throw error;
        return { project, connectError: error.message };
      }
      return { project, connectError: null };
    },
  };
}

export type SetupService = ReturnType<typeof setupService>;

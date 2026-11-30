import type { Actor, ProjectId, UserActor } from '@tail/domain';
import { and, asc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { createSigner, deriveKey, randomToken } from '../crypto.ts';
import {
  githubApps,
  githubInstallationProjects,
  githubInstallations,
  integrations,
} from '../db/schema/index.ts';
import { convertManifest, type InstallationRepository } from '../providers/github-app.ts';
import {
  appManifest,
  GITHUB_WEB_URL,
  githubApiUrl,
  installUrl,
  MANIFEST_VERSION,
  manifestFormUrl,
} from '../providers/github-app-manifest.ts';
import { ProviderError } from '../providers/types.ts';
import { authorize, requireAdmin, requireUser, type ServiceContext } from './context.ts';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  parseInput,
} from './errors.ts';
import {
  appColumns,
  CLOCK_SKEW_MS,
  ConnectRepositoriesInput,
  GITHUB_STATE_TTL_MS,
  type GitHubAppView,
  type InstallationView,
  InstallState,
  installationView,
  ManifestState,
  type RepositoryChoice,
  StartManifestInput,
} from './github-app-model.ts';
import {
  type IntegrationView,
  integrationColumns,
  integrationView,
  schedulePoll,
} from './integrations.ts';

/**
 * The instance's GitHub App: an admin registers it from a manifest, maintainers add it to
 * GitHub accounts and connect the repositories it can see. One app serves the whole instance.
 */
export function githubAppService(ctx: ServiceContext) {
  const { db, secrets, github, jobs } = ctx;
  const signer = createSigner(deriveKey(ctx.config.secretKey, 'github-app'));

  async function requireApp() {
    const [row] = await db.select(appColumns).from(githubApps);
    if (!row) {
      throw new NotFoundError(
        'This instance has no GitHub App yet. An instance admin creates it under Admin → GitHub App.',
      );
    }
    return row;
  }

  /** Who may connect an installation's repositories: an admin, or a project it was added for. */
  async function mayUse(actor: UserActor, projectId: ProjectId | null, installationId: number) {
    if (actor.instanceRole === 'admin') return true;
    if (!projectId) return false;
    const [row] = await db
      .select({ projectId: githubInstallationProjects.projectId })
      .from(githubInstallationProjects)
      .where(
        and(
          eq(githubInstallationProjects.installationId, installationId),
          eq(githubInstallationProjects.projectId, projectId),
        ),
      );
    return Boolean(row);
  }

  async function authorizeTarget(actor: Actor, projectId: ProjectId | null) {
    if (projectId) {
      await authorize(db, actor, projectId, 'integration.manage');
      return requireUser(actor, 'connect GitHub repositories');
    }
    return requireAdmin(actor, 'set up Tail');
  }

  async function requireInstallation(
    actor: Actor,
    projectId: ProjectId | null,
    installationId: number,
  ) {
    const user = await authorizeTarget(actor, projectId);
    const [row] = await db
      .select()
      .from(githubInstallations)
      .where(eq(githubInstallations.installationId, installationId));
    if (!row || !(await mayUse(user, projectId, installationId))) {
      throw new NotFoundError('GitHub installation not found. Add the app to GitHub again.');
    }
    return row;
  }

  async function readRepositories(installationId: number): Promise<InstallationRepository[]> {
    try {
      return await github.repositories(installationId);
    } catch (error) {
      if (error instanceof ProviderError) throw new InvalidInputError(error.message);
      throw error;
    }
  }

  return {
    /** The app, for instance admins; null before one is created. */
    async get(actor: Actor): Promise<GitHubAppView | null> {
      requireAdmin(actor, 'manage the GitHub App');
      const [row] = await db.select(appColumns).from(githubApps);
      return row ?? null;
    },

    /** Whether the app exists, and its public name, for anyone who may connect repositories. */
    async available(): Promise<Pick<GitHubAppView, 'slug' | 'name' | 'webUrl'> | null> {
      const [row] = await db
        .select({ slug: githubApps.slug, name: githubApps.name, webUrl: githubApps.webUrl })
        .from(githubApps);
      return row ?? null;
    },

    /**
     * The form the browser posts to GitHub to register the app: the page URL with a signed
     * state, and the manifest. GitHub sends a one-hour code back to the manifest callback.
     */
    async startManifest(
      actor: Actor,
      input: z.input<typeof StartManifestInput>,
    ): Promise<{ action: string; manifest: string }> {
      const admin = requireAdmin(actor, 'create the GitHub App');
      const data = parseInput(StartManifestInput, input);
      const [existing] = await db.select({ id: githubApps.id }).from(githubApps);
      if (existing) throw new ConflictError('This instance already has a GitHub App.');
      const webUrl = data.webUrl ?? GITHUB_WEB_URL;
      const state = signer.sign(
        'manifest',
        { userId: admin.userId, webUrl, returnTo: data.returnTo },
        GITHUB_STATE_TTL_MS,
      );
      return {
        action: manifestFormUrl({ webUrl, organization: data.organization ?? null, state }),
        manifest: JSON.stringify(
          appManifest({ origin: ctx.config.origin, suffix: randomToken('', 3).toLowerCase() }),
        ),
      };
    },

    /** Trades GitHub's code for the new app and stores it, secrets sealed. */
    async finishManifest(
      actor: Actor,
      input: { code: string; state: string },
    ): Promise<{ returnTo: 'admin' | 'setup' }> {
      const admin = requireAdmin(actor, 'create the GitHub App');
      const state = signer.verify('manifest', input.state, ManifestState);
      if (!state || state.userId !== admin.userId) {
        throw new ForbiddenError(
          'This GitHub App link expired or was started by someone else. Start again from Admin → GitHub App.',
        );
      }
      const apiUrl = githubApiUrl(state.webUrl);
      let app: Awaited<ReturnType<typeof convertManifest>>;
      try {
        app = await convertManifest({ fetch: ctx.fetch, apiUrl, code: input.code });
      } catch (error) {
        if (error instanceof ProviderError) throw new InvalidInputError(error.message);
        throw error;
      }
      const inserted = await db
        .insert(githubApps)
        .values({
          apiUrl,
          webUrl: state.webUrl,
          appId: app.id,
          slug: app.slug,
          name: app.name,
          ownerLogin: app.owner?.login ?? null,
          htmlUrl: app.html_url,
          clientId: app.client_id,
          clientSecretCiphertext: secrets.seal(app.client_secret),
          privateKeyCiphertext: secrets.seal(app.pem),
          webhookSecretCiphertext: secrets.seal(app.webhook_secret),
          manifestVersion: MANIFEST_VERSION,
          createdBy: admin.userId,
        })
        .onConflictDoNothing()
        .returning({ id: githubApps.id });
      if (inserted.length === 0) {
        throw new ConflictError(
          `This instance already has a GitHub App. Delete the new app "${app.name}" on GitHub at ${app.html_url}.`,
        );
      }
      github.forget();
      return { returnTo: state.returnTo };
    },

    /**
     * Forgets the app. Its GitHub integrations pause, since nothing can authenticate them; the
     * app itself stays on GitHub until someone deletes it there.
     */
    async remove(actor: Actor): Promise<void> {
      requireAdmin(actor, 'remove the GitHub App');
      await db.transaction(async (tx) => {
        await tx
          .update(integrations)
          .set({
            status: 'paused',
            lastError:
              'The Tail GitHub App was removed from this instance, so sync is paused. An instance admin creates a new app, then add it to GitHub and connect this repository again.',
          })
          .where(eq(integrations.provider, 'github'));
        await tx.delete(githubApps);
      });
      github.forget();
    },

    /** The "Add to GitHub" link, with state naming the project, or setup when there is none. */
    async installUrl(actor: Actor, projectId: ProjectId | null): Promise<string> {
      const user = await authorizeTarget(actor, projectId);
      const app = await requireApp();
      const state = signer.sign(
        'install',
        { userId: user.userId, projectId, issuedAt: Date.now() },
        GITHUB_STATE_TTL_MS,
      );
      return installUrl({ webUrl: app.webUrl, slug: app.slug, state });
    },

    /**
     * Takes GitHub's return from installing the app. The installation id arrives in the URL, so
     * it is checked against the app, and a project may use it only when the actor is an admin,
     * the project already has it, or GitHub created it after this flow began.
     */
    async finishInstall(
      actor: Actor,
      input: { installationId: number; state: string },
    ): Promise<{ projectId: ProjectId | null; installationId: number }> {
      const user = requireUser(actor, 'install the GitHub App');
      const state = signer.verify('install', input.state, InstallState);
      if (!state || state.userId !== user.userId) {
        throw new ForbiddenError(
          'This GitHub install link expired or was started by someone else. Start again with Add to GitHub.',
        );
      }
      await authorizeTarget(actor, state.projectId);
      const app = await requireApp();
      const info = await github.installation(input.installationId).catch((error: unknown) => {
        if (error instanceof ProviderError) throw new InvalidInputError(error.message);
        throw error;
      });
      if (!info) {
        throw new NotFoundError(
          `GitHub has no installation ${input.installationId} of ${app.name}.`,
        );
      }
      const [stored] = await db.select({ id: githubApps.id }).from(githubApps);
      if (!stored) throw new NotFoundError('The GitHub App was removed. Create it again.');
      await db
        .insert(githubInstallations)
        .values({
          installationId: info.installationId,
          appId: stored.id,
          accountLogin: info.accountLogin,
          accountType: info.accountType,
          htmlUrl: info.htmlUrl,
          suspendedAt: info.suspendedAt,
        })
        .onConflictDoUpdate({
          target: githubInstallations.installationId,
          set: {
            accountLogin: info.accountLogin,
            accountType: info.accountType,
            htmlUrl: info.htmlUrl,
            suspendedAt: info.suspendedAt,
          },
        });
      const fresh = info.createdAt.getTime() >= state.issuedAt - CLOCK_SKEW_MS;
      if (state.projectId) {
        if (!fresh && !(await mayUse(user, state.projectId, info.installationId))) {
          throw new ForbiddenError(
            `${info.accountLogin} added the app to GitHub before you started, so Tail cannot tell it is yours. Ask an instance admin to connect its repositories, or add the app to an account you own.`,
          );
        }
        await db
          .insert(githubInstallationProjects)
          .values({ installationId: info.installationId, projectId: state.projectId })
          .onConflictDoNothing();
      }
      return { projectId: state.projectId, installationId: info.installationId };
    },

    /** The installations a project may connect repositories from; every one for an admin. */
    async installations(actor: Actor, projectId: ProjectId | null): Promise<InstallationView[]> {
      const user = await authorizeTarget(actor, projectId);
      const rows =
        user.instanceRole === 'admin' || !projectId
          ? await db
              .select()
              .from(githubInstallations)
              .orderBy(asc(githubInstallations.accountLogin))
          : await db
              .select({ installation: githubInstallations })
              .from(githubInstallations)
              .innerJoin(
                githubInstallationProjects,
                eq(githubInstallationProjects.installationId, githubInstallations.installationId),
              )
              .where(eq(githubInstallationProjects.projectId, projectId))
              .orderBy(asc(githubInstallations.accountLogin))
              .then((joined) => joined.map((row) => row.installation));
      return rows.map(installationView);
    },

    /** The repositories an installation can see, marked when the project already syncs them. */
    async repositories(
      actor: Actor,
      projectId: ProjectId | null,
      installationId: number,
    ): Promise<RepositoryChoice[]> {
      await requireInstallation(actor, projectId, installationId);
      const repos = await readRepositories(installationId);
      const connected = projectId
        ? await db
            .select({ repo: integrations.repo })
            .from(integrations)
            .where(and(eq(integrations.projectId, projectId), eq(integrations.provider, 'github')))
        : [];
      const names = new Set(connected.map((row) => row.repo.toLowerCase()));
      return repos.map((repo) => ({ ...repo, connected: names.has(repo.fullName.toLowerCase()) }));
    },

    /**
     * Connects repositories the installation can see. A repository the project synced before,
     * paused when the app lost it, is taken over and resumed, so its links survive.
     */
    async connect(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof ConnectRepositoriesInput>,
    ): Promise<IntegrationView[]> {
      const data = parseInput(ConnectRepositoriesInput, input);
      await requireInstallation(actor, projectId, data.installationId);
      const app = await requireApp();
      const visible = new Map(
        (await readRepositories(data.installationId)).map((repo) => [
          repo.fullName.toLowerCase(),
          repo,
        ]),
      );
      const missing = data.repos.filter((repo) => !visible.has(repo.toLowerCase()));
      if (missing.length > 0) {
        throw new InvalidInputError(
          `The Tail GitHub App cannot see ${missing.join(', ')}. Grant it access with Manage on GitHub first.`,
        );
      }
      const { options } = data;
      const rows = await db.transaction(async (tx) => {
        await tx
          .insert(githubInstallationProjects)
          .values({ installationId: data.installationId, projectId })
          .onConflictDoNothing();
        const saved = [];
        for (const name of data.repos) {
          const repo = visible.get(name.toLowerCase())?.fullName ?? name;
          const [row] = await tx
            .insert(integrations)
            .values({
              projectId,
              provider: 'github',
              baseUrl: githubApiUrl(app.webUrl),
              repo,
              githubInstallationId: data.installationId,
              pushNewIssues: options.pushNewIssues,
              importScope: options.importScope,
              importSince: options.importScope === 'since' ? (options.importSince ?? null) : null,
            })
            .onConflictDoUpdate({
              target: [
                integrations.projectId,
                integrations.provider,
                integrations.baseUrl,
                integrations.repo,
              ],
              set: { githubInstallationId: data.installationId, status: 'active', lastError: null },
            })
            .returning(integrationColumns);
          if (!row) throw new Error('Saving the integration returned no row.');
          await jobs.enqueue('sync.poll', { integrationId: row.id }, { tx });
          saved.push(row);
        }
        return saved;
      });
      for (const row of rows) await schedulePoll(jobs, row.id);
      return rows.map((row) => integrationView(ctx, row));
    },

    /**
     * Where to send someone GitHub returns without Tail's state, as after changing an
     * installation on GitHub: the first project they manage that uses it.
     */
    async landing(actor: Actor, installationId: number): Promise<string | null> {
      requireUser(actor, 'open a project');
      const linked = await db
        .select({ projectId: githubInstallationProjects.projectId })
        .from(githubInstallationProjects)
        .where(eq(githubInstallationProjects.installationId, installationId));
      for (const { projectId } of linked) {
        const allowed = await authorize(db, actor, projectId, 'integration.manage').catch(
          () => null,
        );
        if (allowed) return allowed.project.key;
      }
      return null;
    },
  };
}

export type GitHubAppService = ReturnType<typeof githubAppService>;

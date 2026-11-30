import type { Actor } from '@tail/domain';
import { githubApps } from '../db/schema/index.ts';
import {
  accountRedirectUri,
  appSettingsUrl,
  MANIFEST_VERSION,
  missingEvents,
} from '../providers/github-app-manifest.ts';
import { ProviderError } from '../providers/types.ts';
import { requireAdmin, requireWriteScope, type ServiceContext } from './context.ts';
import { NotFoundError } from './errors.ts';

/**
 * What an admin still has to change on GitHub, since GitHub has no API to update an existing
 * app's redirect URIs or events. Each part is done or not; `done` when nothing is left.
 */
export type GitHubAppChecklist = {
  /** The app's settings on GitHub, or its public page when GitHub couldn't say who owns it. */
  settingsUrl: string;
  redirectUri: { url: string; done: boolean };
  /** The events Tail needs that the app lacks, or why GitHub couldn't be asked. */
  events: { missing: string[]; error: null } | { missing: null; error: string };
  done: boolean;
};

type AppRow = { manifestVersion: number; callbackConfirmedAt: Date | null };

/**
 * Whether GitHub will send a user back to Tail's account-link route: the app was registered
 * from a manifest that names it, an admin said they added it, or a link has already worked.
 */
export const redirectUriReady = (app: AppRow): boolean =>
  app.manifestVersion >= MANIFEST_VERSION || app.callbackConfirmedAt !== null;

export function githubAppChecklistService(ctx: ServiceContext) {
  const { db, github } = ctx;

  return {
    /** Whether the app's redirect URI works, for anyone; null when there is no app. */
    async redirectUriReady(): Promise<boolean | null> {
      const [app] = await db
        .select({
          manifestVersion: githubApps.manifestVersion,
          callbackConfirmedAt: githubApps.callbackConfirmedAt,
        })
        .from(githubApps);
      return app ? redirectUriReady(app) : null;
    },

    /** The update checklist for instance admins, read live from GitHub; null without an app. */
    async get(actor: Actor): Promise<GitHubAppChecklist | null> {
      requireAdmin(actor, 'manage the GitHub App');
      const [app] = await db.select().from(githubApps);
      if (!app) return null;
      const live = await github.app().catch((error: unknown) => {
        if (error instanceof ProviderError) return error;
        throw error;
      });
      const events =
        live instanceof ProviderError
          ? { missing: null, error: live.message }
          : { missing: missingEvents(live.events), error: null };
      const owner = live instanceof ProviderError ? null : live.owner;
      const redirect = { url: accountRedirectUri(ctx.config.origin), done: redirectUriReady(app) };
      return {
        settingsUrl: owner
          ? appSettingsUrl({ webUrl: app.webUrl, slug: app.slug, owner })
          : app.htmlUrl,
        redirectUri: redirect,
        events,
        done: redirect.done && events.missing?.length === 0,
      };
    },

    /** Records the admin's word that the redirect URI is on the app now. */
    async confirmRedirectUri(actor: Actor): Promise<void> {
      const admin = requireAdmin(actor, 'manage the GitHub App');
      requireWriteScope(admin, 'manage the GitHub App');
      const updated = await db
        .update(githubApps)
        .set({ callbackConfirmedAt: ctx.now?.() ?? new Date() })
        .returning({ id: githubApps.id });
      if (updated.length === 0) {
        throw new NotFoundError(
          'This instance has no GitHub App. Create it under Admin → GitHub App.',
        );
      }
    },
  };
}

export type GitHubAppChecklistService = ReturnType<typeof githubAppChecklistService>;

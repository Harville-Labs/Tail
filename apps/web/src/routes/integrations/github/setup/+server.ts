import { error, redirect } from '@sveltejs/kit';
import { asHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

/**
 * GitHub returns here after the app is installed or its repositories change. A return Tail
 * started carries its state; one started on GitHub does not, and goes to a project that uses
 * the installation.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const installationId = Number(url.searchParams.get('installation_id'));
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    error(400, 'GitHub sent no installation. Start again with Add to GitHub.');
  }
  const { services } = await runtime();
  const state = url.searchParams.get('state');
  let back: string;
  try {
    if (state) {
      const done = await services.githubApp.finishInstall(actor, { installationId, state });
      if (done.projectId) {
        const project = await services.projects.get(actor, done.projectId);
        back = `/projects/${project.key}/settings/integrations?installation=${installationId}`;
      } else {
        back = `/setup?provider=github&installation=${installationId}`;
      }
    } else {
      const key = await services.githubApp.landing(actor, installationId);
      back = key
        ? `/projects/${key}/settings/integrations?installation=${installationId}`
        : '/projects';
    }
  } catch (caught) {
    asHttpError(caught);
  }
  redirect(303, back);
};

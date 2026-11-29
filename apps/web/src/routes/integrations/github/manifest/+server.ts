import { redirect } from '@sveltejs/kit';
import { asHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

/** GitHub returns here after the admin confirms the app, with a one-hour code to exchange. */
export const GET: RequestHandler = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  let back: string;
  try {
    const { returnTo } = await services.githubApp.finishManifest(actor, {
      code: url.searchParams.get('code') ?? '',
      state: url.searchParams.get('state') ?? '',
    });
    back = returnTo === 'setup' ? '/setup?provider=github' : '/admin/github?created=1';
  } catch (caught) {
    asHttpError(caught);
  }
  redirect(303, back);
};

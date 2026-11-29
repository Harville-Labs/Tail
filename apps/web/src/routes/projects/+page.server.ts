import { redirect } from '@sveltejs/kit';
import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  if (await services.setup.due(actor)) redirect(303, '/setup');
  return { projects: await orHttpError(services.projects.list(actor)) };
};

import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, params, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { project: await orHttpError(services.projects.getByKey(actor, params.key)) };
};

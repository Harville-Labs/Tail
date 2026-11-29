import { redirect } from '@sveltejs/kit';
import { projectKey } from '#lib/live.ts';
import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project, cycleSettings } = await parent();
  if (!cycleSettings.enabled) redirect(303, `/projects/${project.key}`);
  depends(projectKey(project.id));
  const { services } = await runtime();
  return { list: await orHttpError(services.cycles.list(actor, project.id)) };
};

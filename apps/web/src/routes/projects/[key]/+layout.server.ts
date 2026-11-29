import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, params, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const project = await orHttpError(services.projects.getByKey(actor, params.key));
  const [labels, members, alerts] = await Promise.all([
    orHttpError(services.labels.list(actor, project.id)),
    orHttpError(services.memberships.list(actor, project.id)),
    orHttpError(services.alertSettings.get(actor)),
  ]);
  const watching = alerts.projects.some((p) => p.projectId === project.id && p.watching);
  return { project, labels, members, watching };
};

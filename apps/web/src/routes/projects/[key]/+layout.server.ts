import { statusesKey } from '#lib/live.ts';
import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ depends, locals, params, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const project = await orHttpError(services.projects.getByKey(actor, params.key));
  depends(statusesKey(project.id));
  const [labels, statuses, milestones, cycleSettings, cycles, members, watching] =
    await Promise.all([
      orHttpError(services.labels.list(actor, project.id)),
      orHttpError(services.statuses.list(actor, project.id)),
      orHttpError(services.milestones.list(actor, project.id)),
      orHttpError(services.cycles.settings(actor, project.id)),
      orHttpError(services.cycles.list(actor, project.id)),
      orHttpError(services.memberships.list(actor, project.id)),
      orHttpError(services.alertSettings.projectWatching(actor, project.id)),
    ]);
  return { project, labels, statuses, milestones, cycleSettings, cycles, members, watching };
};

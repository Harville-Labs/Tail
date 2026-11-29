import { projectKey } from '#lib/live.ts';
import { milestoneInput, milestoneValues } from '#lib/milestone-form.ts';
import { failAction, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  depends(projectKey(project.id));
  const { services } = await runtime();
  return { milestones: await orHttpError(services.milestones.list(actor, project.id)) };
};

export const actions: Actions = {
  create: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const values = milestoneValues(await request.formData());
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      await services.milestones.create(actor, project.id, milestoneInput(values));
    } catch (caught) {
      return failAction(caught, values);
    }
    return { created: values.title };
  },
};

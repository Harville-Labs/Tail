import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions } from './$types';

export const actions: Actions = {
  default: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = { name: formText(form, 'name'), description: formText(form, 'description') };
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      await services.projects.update(actor, project.id, values);
    } catch (caught) {
      return failAction(caught, values);
    }
    return { saved: true };
  },
};

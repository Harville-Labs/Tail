import { redirect } from '@sveltejs/kit';
import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
  redirect(303, `/projects/${params.key}`);
};

export const actions: Actions = {
  default: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      await services.alertSettings.setProject(actor, project.id, {
        watching: formText(form, 'watching') === 'on',
      });
    } catch (caught) {
      return failAction(caught, {});
    }
    const back = formText(form, 'back');
    redirect(303, back.startsWith(`/projects/${params.key}`) ? back : `/projects/${params.key}`);
  },
};

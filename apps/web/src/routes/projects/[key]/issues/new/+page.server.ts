import { redirect } from '@sveltejs/kit';
import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions } from './$types';

export const actions: Actions = {
  default: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = { title: formText(form, 'title'), body: formText(form, 'body') };
    const { services } = await runtime();
    let path: string;
    try {
      const project = await services.projects.getByKey(actor, params.key);
      const issue = await services.issues.create(actor, project.id, values);
      path = `/projects/${project.key}/issues/${issue.number}`;
    } catch (caught) {
      return failAction(caught, values);
    }
    redirect(303, path);
  },
};

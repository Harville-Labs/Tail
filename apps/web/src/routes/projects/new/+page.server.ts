import { redirect } from '@sveltejs/kit';
import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
  requireSession(locals, url);
};

export const actions: Actions = {
  default: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = {
      key: formText(form, 'key'),
      name: formText(form, 'name'),
      description: formText(form, 'description'),
    };
    const { services } = await runtime();
    let key: string;
    try {
      key = (await services.projects.create(actor, values)).key;
    } catch (caught) {
      return failAction(caught, values);
    }
    redirect(303, `/projects/${key}`);
  },
};

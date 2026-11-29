import { redirect } from '@sveltejs/kit';
import { parseRepositoryChoice } from '#lib/issue-form.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const { services } = await runtime();
  return {
    repositories: await orHttpError(services.repositories.listForProject(actor, project.id)),
  };
};

export const actions: Actions = {
  default: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = { title: formText(form, 'title'), body: formText(form, 'body') };
    const { services } = await runtime();
    let path: string;
    try {
      const project = await services.projects.getByKey(actor, params.key);
      const repositories = parseRepositoryChoice(form);
      const issue = await services.issues.create(actor, project.id, {
        ...values,
        ...(repositories !== undefined && { repositories }),
      });
      path = `/projects/${project.key}/issues/${issue.number}`;
    } catch (caught) {
      return failAction(caught, values);
    }
    redirect(303, path);
  },
};

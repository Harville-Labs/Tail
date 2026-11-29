import { fail, redirect } from '@sveltejs/kit';
import { allowed } from '#lib/access.ts';
import { parseNewIssue, parseRepositoryChoice } from '#lib/issue-form.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const { services } = await runtime();
  const [repositories, templates] = await Promise.all([
    orHttpError(services.repositories.listForProject(actor, project.id)),
    orHttpError(services.templates.list(actor, project.id)),
  ]);
  return { repositories, templates, canTriage: allowed(project.role, 'issue.triage') };
};

export const actions: Actions = {
  default: async ({ locals, request, url, params }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = {
      title: formText(form, 'title'),
      body: formText(form, 'body'),
      templateId: formText(form, 'templateId'),
    };
    const parsed = parseNewIssue(form);
    if (!parsed.ok) return fail(400, { message: parsed.message, values });
    const { services } = await runtime();
    let path: string;
    try {
      const project = await services.projects.getByKey(actor, params.key);
      const repositories = parseRepositoryChoice(form);
      const issue = await services.issues.create(actor, project.id, {
        ...parsed.issue,
        ...(repositories !== undefined && { repositories }),
      });
      path = `/projects/${project.key}/issues/${issue.number}`;
    } catch (caught) {
      return failAction(caught, values);
    }
    redirect(303, path);
  },
};

import { error, fail } from '@sveltejs/kit';
import { IntegrationId } from '@tail/domain';
import { allowed } from '#lib/access.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  if (!allowed(project.role, 'template.manage')) {
    error(403, 'Issue templates are managed by maintainers and owners.');
  }
  const { services } = await runtime();
  return { sources: await orHttpError(services.templateImport.sources(actor, project.id)) };
};

export const actions: Actions = {
  default: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const integrationId = IntegrationId.safeParse(formText(form, 'integrationId'));
    const paths = form.getAll('paths').filter((v) => typeof v === 'string');
    if (!integrationId.success || paths.length === 0) {
      return fail(400, { message: 'Choose at least one template to import.', values: {} });
    }
    try {
      const actor = requireSession(locals, url);
      const { services } = await runtime();
      const project = await services.projects.getByKey(actor, params.key);
      const result = await services.templateImport.import(actor, project.id, {
        integrationId: integrationId.data,
        paths,
        createMissingLabels: formText(form, 'createMissingLabels') === 'on',
      });
      return { result };
    } catch (caught) {
      return failAction(caught, {});
    }
  },
};

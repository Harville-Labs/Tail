import { error, fail } from '@sveltejs/kit';
import { TemplateId } from '@tail/domain';
import { allowed } from '#lib/access.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { parseTemplateForm } from '#lib/template-form.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  if (!allowed(project.role, 'template.manage')) {
    error(403, 'Issue templates are managed by maintainers and owners.');
  }
  const { services } = await runtime();
  const [templates, repositories] = await Promise.all([
    orHttpError(services.templates.list(actor, project.id, { archived: true })),
    orHttpError(services.repositories.listForProject(actor, project.id)),
  ]);
  return { templates, providers: [...new Set(repositories.map((r) => r.provider))].sort() };
};

async function context(locals: App.Locals, url: URL, key: string) {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { actor, services, project: await services.projects.getByKey(actor, key) };
}

const missing = (what: string) =>
  fail(400, { message: `Choose a template to ${what}.`, values: {} });

export const actions: Actions = {
  create: async ({ locals, params, request, url }) => {
    const parsed = parseTemplateForm(await request.formData());
    if (!parsed.ok) return fail(400, { message: parsed.message, values: {} });
    try {
      const ctx = await context(locals, url, params.key);
      await ctx.services.templates.create(ctx.actor, ctx.project.id, parsed.fields);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { saved: true };
  },
  update: async ({ locals, request, url }) => {
    const form = await request.formData();
    const id = TemplateId.safeParse(formText(form, 'id'));
    if (!id.success) return missing('change');
    const parsed = parseTemplateForm(form);
    if (!parsed.ok) return fail(400, { message: parsed.message, values: {} });
    try {
      const { services } = await runtime();
      await services.templates.update(requireSession(locals, url), id.data, parsed.fields);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { saved: true };
  },
  archive: async ({ locals, request, url }) => {
    const form = await request.formData();
    const id = TemplateId.safeParse(formText(form, 'id'));
    if (!id.success) return missing('archive');
    try {
      const { services } = await runtime();
      await services.templates.update(requireSession(locals, url), id.data, {
        archived: formText(form, 'archived') === 'true',
      });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { archived: true };
  },
  reorder: async ({ locals, params, request, url }) => {
    const ids = (await request.formData()).getAll('ids').map((v) => TemplateId.safeParse(v));
    if (ids.some((r) => !r.success)) return missing('move');
    try {
      const ctx = await context(locals, url, params.key);
      await ctx.services.templates.reorder(ctx.actor, ctx.project.id, {
        ids: ids.flatMap((r) => (r.success ? [r.data] : [])),
      });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { reordered: true };
  },
  remove: async ({ locals, request, url }) => {
    const id = TemplateId.safeParse(formText(await request.formData(), 'id'));
    if (!id.success) return missing('delete');
    try {
      const { services } = await runtime();
      await services.templates.remove(requireSession(locals, url), id.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { removed: true };
  },
};

import { error, fail } from '@sveltejs/kit';
import { StatusCategory, StatusId } from '@tail/domain';
import { allowed } from '#lib/access.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  if (!allowed(project.role, 'status.manage')) {
    error(403, 'Statuses are managed by maintainers and owners.');
  }
  const { services } = await runtime();
  const counts = await orHttpError(services.statuses.issueCounts(actor, project.id));
  return { issueCounts: Object.fromEntries(counts) as Record<string, number> };
};

async function context(locals: App.Locals, url: URL, key: string) {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { actor, services, project: await services.projects.getByKey(actor, key) };
}

const missing = (what: string) => fail(400, { message: `Choose a status to ${what}.`, values: {} });

export const actions: Actions = {
  create: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const values = { name: formText(form, 'name'), color: formText(form, 'color') };
    const category = StatusCategory.safeParse(formText(form, 'category'));
    if (!category.success) {
      return fail(400, { message: 'Choose a category for the status.', values });
    }
    try {
      const ctx = await context(locals, url, params.key);
      await ctx.services.statuses.create(ctx.actor, ctx.project.id, {
        ...values,
        category: category.data,
      });
    } catch (caught) {
      return failAction(caught, values);
    }
    return { created: values.name };
  },
  update: async ({ locals, request, url }) => {
    const form = await request.formData();
    const id = StatusId.safeParse(formText(form, 'id'));
    const values = { name: formText(form, 'name'), color: formText(form, 'color') };
    if (!id.success) return missing('change');
    try {
      const { services } = await runtime();
      await services.statuses.update(requireSession(locals, url), id.data, values);
    } catch (caught) {
      return failAction(caught, values);
    }
    return { updated: true };
  },
  reorder: async ({ locals, request, url }) => {
    const form = await request.formData();
    const id = StatusId.safeParse(formText(form, 'id'));
    const index = Number(formText(form, 'index'));
    if (!id.success) return missing('move');
    try {
      const { services } = await runtime();
      await services.statuses.reorder(requireSession(locals, url), id.data, { index });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { reordered: true };
  },
  remove: async ({ locals, request, url }) => {
    const form = await request.formData();
    const id = StatusId.safeParse(formText(form, 'id'));
    const replacement = formText(form, 'replacementId');
    const replacementId = replacement ? StatusId.safeParse(replacement) : null;
    if (!id.success || replacementId?.success === false) return missing('delete');
    try {
      const { services } = await runtime();
      await services.statuses.remove(requireSession(locals, url), id.data, {
        replacementId: replacementId?.data ?? null,
      });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { removed: true };
  },
};

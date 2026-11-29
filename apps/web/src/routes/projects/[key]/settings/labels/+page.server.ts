import { fail } from '@sveltejs/kit';
import { LabelId } from '@tail/domain';
import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions } from './$types';

async function context(locals: App.Locals, url: URL, key: string) {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { actor, services, project: await services.projects.getByKey(actor, key) };
}

export const actions: Actions = {
  create: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const values = {
      name: formText(form, 'name'),
      color: formText(form, 'color'),
      description: formText(form, 'description'),
    };
    try {
      const ctx = await context(locals, url, params.key);
      await ctx.services.labels.create(ctx.actor, ctx.project.id, values);
    } catch (caught) {
      return failAction(caught, values);
    }
    return { created: values.name };
  },
  update: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const id = LabelId.safeParse(formText(form, 'id'));
    const values = {
      name: formText(form, 'name'),
      color: formText(form, 'color'),
      description: formText(form, 'description'),
    };
    if (!id.success) return fail(400, { message: 'Choose a label to change.', values });
    try {
      const ctx = await context(locals, url, params.key);
      await ctx.services.labels.update(ctx.actor, ctx.project.id, id.data, values);
    } catch (caught) {
      return failAction(caught, values);
    }
    return { updated: true };
  },
  remove: async ({ locals, params, request, url }) => {
    const id = LabelId.safeParse(formText(await request.formData(), 'id'));
    if (!id.success) return fail(400, { message: 'Choose a label to delete.', values: {} });
    try {
      const ctx = await context(locals, url, params.key);
      await ctx.services.labels.remove(ctx.actor, ctx.project.id, id.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { removed: true };
  },
};

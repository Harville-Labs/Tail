import { fail } from "@sveltejs/kit";
import { LabelId } from "@tail/domain";
import { failAction, formText } from "#lib/server/guards.ts";
import { projectContext } from "#lib/server/project-context.ts";
import type { Actions } from "./$types";

export const actions: Actions = {
  create: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const values = {
      name: formText(form, "name"),
      color: formText(form, "color"),
      description: formText(form, "description"),
    };
    try {
      const ctx = await projectContext(locals, url, params.key);
      await ctx.services.labels.create(ctx.actor, ctx.project.id, values);
    } catch (caught) {
      return failAction(caught, values);
    }
    return { created: values.name };
  },
  update: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const id = LabelId.safeParse(formText(form, "id"));
    const values = {
      name: formText(form, "name"),
      color: formText(form, "color"),
      description: formText(form, "description"),
    };
    if (!id.success) return fail(400, { message: "Choose a label to change.", values });
    try {
      const ctx = await projectContext(locals, url, params.key);
      await ctx.services.labels.update(ctx.actor, ctx.project.id, id.data, values);
    } catch (caught) {
      return failAction(caught, values);
    }
    return { updated: true };
  },
  remove: async ({ locals, params, request, url }) => {
    const id = LabelId.safeParse(formText(await request.formData(), "id"));
    if (!id.success) return fail(400, { message: "Choose a label to delete.", values: {} });
    try {
      const ctx = await projectContext(locals, url, params.key);
      await ctx.services.labels.remove(ctx.actor, ctx.project.id, id.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { removed: true };
  },
};

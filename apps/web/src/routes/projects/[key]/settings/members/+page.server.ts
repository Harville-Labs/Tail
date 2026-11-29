import { fail } from '@sveltejs/kit';
import { ProjectRole, UserId } from '@tail/domain';
import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions } from './$types';

async function project(locals: App.Locals, url: URL, key: string) {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { actor, services, project: await services.projects.getByKey(actor, key) };
}

export const actions: Actions = {
  add: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const values = { email: formText(form, 'email'), role: formText(form, 'role') };
    const role = ProjectRole.safeParse(values.role);
    if (!role.success) return fail(400, { message: 'Choose a role from the list.', values });
    try {
      const ctx = await project(locals, url, params.key);
      await ctx.services.memberships.add(ctx.actor, ctx.project.id, {
        email: values.email,
        role: role.data,
      });
    } catch (caught) {
      return failAction(caught, values);
    }
    return { added: values.email };
  },
  role: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const userId = UserId.safeParse(formText(form, 'userId'));
    const role = ProjectRole.safeParse(formText(form, 'role'));
    if (!userId.success || !role.success) {
      return fail(400, { message: 'Choose a member and a role.', values: {} });
    }
    try {
      const ctx = await project(locals, url, params.key);
      await ctx.services.memberships.changeRole(ctx.actor, ctx.project.id, userId.data, role.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { changed: true };
  },
  remove: async ({ locals, params, request, url }) => {
    const userId = UserId.safeParse(formText(await request.formData(), 'userId'));
    if (!userId.success) return fail(400, { message: 'Choose a member to remove.', values: {} });
    try {
      const ctx = await project(locals, url, params.key);
      await ctx.services.memberships.remove(ctx.actor, ctx.project.id, userId.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { removed: true };
  },
};

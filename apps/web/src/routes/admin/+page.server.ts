import { fail } from '@sveltejs/kit';
import { InstanceRole, UserId } from '@tail/domain';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { users: await orHttpError(services.users.list(actor)) };
};

export const actions: Actions = {
  role: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const userId = UserId.safeParse(formText(form, 'userId'));
    const role = InstanceRole.safeParse(formText(form, 'role'));
    if (!userId.success || !role.success) {
      return fail(400, { message: 'Choose a user and a role.', values: {} });
    }
    const { services } = await runtime();
    try {
      await services.users.setInstanceRole(actor, userId.data, role.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { changed: true };
  },
};

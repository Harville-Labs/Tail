import { error, fail } from '@sveltejs/kit';
import { AccountLinkId, UserId } from '@tail/domain';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

function userIdOf(param: string): UserId {
  const id = UserId.safeParse(param);
  if (!id.success) error(404, 'User not found.');
  return id.data;
}

export const load: PageServerLoad = async ({ locals, params, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const userId = userIdOf(params.id);
  const [users, links, linkable] = await Promise.all([
    orHttpError(services.users.list(actor)),
    orHttpError(services.accountLinks.listFor(actor, userId)),
    orHttpError(services.accountLinks.linkable(actor)),
  ]);
  const person = users.find((candidate) => candidate.id === userId);
  if (!person) error(404, 'User not found.');
  return { person, links, linkable };
};

export const actions: Actions = {
  link: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = { target: formText(form, 'target'), login: formText(form, 'login') };
    const [provider, ...rest] = values.target.split(' ');
    if (provider !== 'github' && provider !== 'gitlab') {
      return fail(400, { message: 'Choose GitHub or a GitLab instance.', values });
    }
    const { services } = await runtime();
    try {
      await services.accountLinks.setByAdmin(actor, {
        userId: userIdOf(params.id),
        provider,
        baseUrl: rest.join(' '),
        login: values.login,
      });
    } catch (caught) {
      return failAction(caught, values);
    }
    return { linked: true };
  },
  unlink: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const id = AccountLinkId.safeParse(formText(await request.formData(), 'id'));
    if (!id.success) return fail(400, { message: 'Choose an account to unlink.', values: {} });
    const { services } = await runtime();
    try {
      await services.accountLinks.remove(actor, id.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { unlinked: true };
  },
};

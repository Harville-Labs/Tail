import { fail } from '@sveltejs/kit';
import { AccountLinkId } from '@tail/domain';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const [linkable, links] = await Promise.all([
    orHttpError(services.accountLinks.linkable(actor)),
    orHttpError(services.accountLinks.listMine(actor)),
  ]);
  return { linkable, links, linked: url.searchParams.get('linked') };
};

export const actions: Actions = {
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
  gitlabCode: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = { baseUrl: formText(form, 'baseUrl'), username: formText(form, 'username') };
    const { services } = await runtime();
    try {
      return { gitlab: await services.accountLinks.startGitLab(actor, values) };
    } catch (caught) {
      return failAction(caught, values);
    }
  },
  gitlabVerify: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = {
      token: formText(form, 'token'),
      code: formText(form, 'code'),
      username: formText(form, 'username'),
      webUrl: formText(form, 'webUrl'),
    };
    const { services } = await runtime();
    try {
      const login = await services.accountLinks.verifyGitLab(actor, { token: values.token });
      return { verified: login };
    } catch (caught) {
      return failAction(caught, values);
    }
  },
};

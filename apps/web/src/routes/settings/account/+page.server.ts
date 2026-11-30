import { fail } from '@sveltejs/kit';
import { AccountLinkId } from '@tail/domain';
import {
  confirmRedirectUri,
  gitlabLinkActions,
  openChecklist,
} from '#lib/server/account-link-actions.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const [linkable, links, githubRedirectReady] = await Promise.all([
    orHttpError(services.accountLinks.linkable(actor)),
    orHttpError(services.accountLinks.listMine(actor)),
    services.githubAppChecklist.redirectUriReady(),
  ]);
  return {
    linkable,
    links,
    linked: url.searchParams.get('linked'),
    githubRedirectReady: githubRedirectReady ?? false,
    checklist: githubRedirectReady === false ? await orHttpError(openChecklist(locals)) : null,
  };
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
  ...gitlabLinkActions,
  confirmRedirectUri,
};

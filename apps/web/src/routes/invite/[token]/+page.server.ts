import { redirect } from '@sveltejs/kit';
import { failAction, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { welcomePath } from '#lib/welcome.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, url }) => {
  const { services } = await runtime();
  const invite = await services.invites.preview(params.token);
  const next = encodeURIComponent(url.pathname);
  return {
    invite,
    signedInAs: locals.session?.email ?? null,
    signUpHref: invite
      ? `/sign-up?next=${next}&email=${encodeURIComponent(invite.email)}`
      : '/sign-up',
    signInHref: `/sign-in?next=${next}`,
  };
};

export const actions: Actions = {
  default: async ({ locals, params, url }) => {
    const actor = requireSession(locals, url);
    const { services } = await runtime();
    let projectKey: string;
    try {
      ({ projectKey } = await services.invites.accept(actor, params.token));
    } catch (caught) {
      return failAction(caught, {});
    }
    redirect(303, welcomePath(`/projects/${projectKey}`));
  },
};

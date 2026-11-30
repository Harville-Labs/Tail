import { redirect } from '@sveltejs/kit';
import {
  confirmRedirectUri,
  gitlabLinkActions,
  openChecklist,
} from '#lib/server/account-link-actions.ts';
import { failAction, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { welcomeNext, welcomeStepPath } from '#lib/welcome.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const status = await orHttpError(services.accountPrompt.status(actor));
  const needsChecklist =
    status.githubRedirectReady === false &&
    status.steps.some((step) => step.provider === 'github' && !step.login);
  const next = welcomeNext(url);
  return {
    ...status,
    next,
    here: welcomeStepPath(next),
    linked: url.searchParams.get('linked'),
    checklist: needsChecklist ? await orHttpError(openChecklist(locals)) : null,
  };
};

export const actions: Actions = {
  skip: async ({ locals, url }) => {
    const actor = requireSession(locals, url);
    const { services } = await runtime();
    try {
      await services.accountPrompt.dismiss(actor);
    } catch (caught) {
      return failAction(caught, {});
    }
    redirect(303, welcomeNext(url));
  },
  ...gitlabLinkActions,
  confirmRedirectUri,
};

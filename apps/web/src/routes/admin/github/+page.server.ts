import { confirmRedirectUri, openChecklist } from '#lib/server/account-link-actions.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services, config } = await runtime();
  const app = await orHttpError(services.githubApp.get(actor));
  return {
    app,
    installations: app ? await orHttpError(services.githubApp.installations(actor, null)) : [],
    checklist: app ? await orHttpError(openChecklist(locals)) : null,
    origin: config.origin,
    created: url.searchParams.has('created'),
  };
};

export const actions: Actions = {
  start: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const organization =
      formText(form, 'owner') === 'organization' ? formText(form, 'organization') : '';
    const webUrl = formText(form, 'webUrl').trim();
    const { services } = await runtime();
    try {
      const prepared = await services.githubApp.startManifest(actor, {
        returnTo: formText(form, 'returnTo') === 'setup' ? 'setup' : 'admin',
        ...(organization.trim() && { organization: organization.trim() }),
        ...(webUrl && { webUrl }),
      });
      return { prepared };
    } catch (caught) {
      return failAction(caught, {});
    }
  },

  confirmRedirectUri,

  remove: async ({ locals, url }) => {
    const actor = requireSession(locals, url);
    const { services } = await runtime();
    try {
      await services.githubApp.remove(actor);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { removed: true };
  },
};

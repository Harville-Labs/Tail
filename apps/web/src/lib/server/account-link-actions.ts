import type { RequestEvent } from '@sveltejs/kit';
import { failAction, formText, requireSession } from './guards.ts';
import { runtime } from './runtime.ts';

/** The GitLab status-code link, shared by Settings → Linked accounts and the welcome step. */
export const gitlabLinkActions = {
  gitlabCode: async ({ locals, request, url }: RequestEvent) => {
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
  gitlabVerify: async ({ locals, request, url }: RequestEvent) => {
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

/** "I've added it" on the GitHub App checklist. */
export async function confirmRedirectUri({ locals, url }: RequestEvent) {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  try {
    await services.githubAppChecklist.confirmRedirectUri(actor);
  } catch (caught) {
    return failAction(caught, {});
  }
  return { redirectConfirmed: true };
}

/** The checklist for an instance admin, or null for everyone else and when nothing is left. */
export async function openChecklist(locals: App.Locals) {
  const actor = locals.session?.actor;
  if (actor?.instanceRole !== 'admin') return null;
  const { services } = await runtime();
  const checklist = await services.githubAppChecklist.get(actor);
  return checklist && !checklist.done ? checklist : null;
}

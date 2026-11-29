import { error, redirect } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import { formText } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

async function resetAvailable() {
  const { auth, config, services } = await runtime();
  if (!config.mail || !services.signInMethods.options().passwordEnabled) {
    error(404, 'Password reset needs password sign-in and an SMTP server on this Tail instance.');
  }
  return auth;
}

export const load: PageServerLoad = async ({ locals }) => {
  if (locals.session) redirect(303, '/projects');
  await resetAvailable();
};

export const actions: Actions = {
  default: async ({ request }) => {
    const email = formText(await request.formData(), 'email').trim();
    const auth = await resetAvailable();
    try {
      await auth.api.requestPasswordReset({
        body: { email, redirectTo: '/reset-password' },
        headers: request.headers,
      });
    } catch (caught) {
      if (!(caught instanceof APIError)) throw caught;
    }
    return { sent: true };
  },
};

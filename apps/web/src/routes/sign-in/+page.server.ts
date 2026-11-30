import { redirect } from '@sveltejs/kit';
import { afterSignIn, authAction, ssoAction, ssoErrorMessage } from '#lib/server/auth-form.ts';
import { formText } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { welcomeNext } from '#lib/welcome.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  if (locals.session) redirect(303, welcomeNext(url));
  const { config, services } = await runtime();
  return {
    methods: services.signInMethods.options(),
    ssoError: ssoErrorMessage(url),
    canResetPassword: config.mail !== null,
    passwordReset: url.searchParams.get('reset') === 'done',
  };
};

export const actions: Actions = {
  password: async ({ request, url }) => {
    const form = await request.formData();
    const email = formText(form, 'email');
    const password = formText(form, 'password');
    const { auth } = await runtime();
    return authAction(url, { email }, () =>
      auth.api.signInEmail({
        body: { email, password, callbackURL: afterSignIn(url) },
        headers: request.headers,
      }),
    );
  },
  sso: ({ request, url }) => ssoAction(request, url),
};

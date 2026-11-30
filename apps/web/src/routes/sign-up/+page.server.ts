import { redirect } from '@sveltejs/kit';
import { afterSignIn, authAction, authFailure, ssoAction } from '#lib/server/auth-form.ts';
import { formText } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { welcomeNext } from '#lib/welcome.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  if (locals.session) redirect(303, welcomeNext(url));
  const { services } = await runtime();
  return { methods: services.signInMethods.options() };
};

export const actions: Actions = {
  password: async ({ request, url }) => {
    const form = await request.formData();
    const name = formText(form, 'name').trim();
    const email = formText(form, 'email').trim();
    const password = formText(form, 'password');
    const { auth, config } = await runtime();
    const signUp = () =>
      auth.api.signUpEmail({
        body: { name, email, password, callbackURL: afterSignIn(url) },
        headers: request.headers,
      });
    if (!config.mail) return authAction(url, { email, name }, signUp);
    try {
      await signUp();
    } catch (caught) {
      return authFailure(caught, { email, name });
    }
    return { checkEmail: email };
  },
  sso: ({ request, url }) => ssoAction(request, url),
};

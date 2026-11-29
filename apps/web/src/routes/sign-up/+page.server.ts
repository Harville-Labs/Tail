import { redirect } from '@sveltejs/kit';
import { authAction, safeNext, ssoAction } from '#lib/server/auth-form.ts';
import { formText } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  if (locals.session) redirect(303, safeNext(url));
  const { services } = await runtime();
  return { methods: services.signInMethods.options() };
};

export const actions: Actions = {
  password: async ({ request, url }) => {
    const form = await request.formData();
    const name = formText(form, 'name').trim();
    const email = formText(form, 'email').trim();
    const password = formText(form, 'password');
    const { auth } = await runtime();
    return authAction(url, { email, name }, () =>
      auth.api.signUpEmail({ body: { name, email, password }, headers: request.headers }),
    );
  },
  sso: ({ request, url }) => ssoAction(request, url),
};

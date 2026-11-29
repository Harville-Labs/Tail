import { redirect } from '@sveltejs/kit';
import { authAction, safeNext } from '#lib/server/auth-form.ts';
import { formText } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
  if (locals.session) redirect(303, safeNext(url));
};

export const actions: Actions = {
  default: async ({ request, url }) => {
    const form = await request.formData();
    const email = formText(form, 'email');
    const password = formText(form, 'password');
    const { auth } = await runtime();
    return authAction(url, { email }, () =>
      auth.api.signInEmail({ body: { email, password }, headers: request.headers }),
    );
  },
};

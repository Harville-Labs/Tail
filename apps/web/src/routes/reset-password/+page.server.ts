import { fail, redirect } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import { formText } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
  const token = url.searchParams.get('token') ?? '';
  return { token, invalid: !token || url.searchParams.get('error') === 'INVALID_TOKEN' };
};

export const actions: Actions = {
  default: async ({ request }) => {
    const form = await request.formData();
    const token = formText(form, 'token');
    const newPassword = formText(form, 'password');
    const { auth } = await runtime();
    try {
      await auth.api.resetPassword({ body: { token, newPassword }, headers: request.headers });
    } catch (caught) {
      if (!(caught instanceof APIError)) throw caught;
      return fail(400, {
        message:
          caught.body?.code === 'INVALID_TOKEN'
            ? 'This reset link was used or has expired. Ask for a new one.'
            : caught.message,
      });
    }
    redirect(303, '/sign-in?reset=done');
  },
};

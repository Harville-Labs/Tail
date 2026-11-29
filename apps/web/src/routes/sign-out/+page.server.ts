import { redirect } from '@sveltejs/kit';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
  redirect(303, '/');
};

export const actions: Actions = {
  default: async ({ request }) => {
    const { auth } = await runtime();
    await auth.api.signOut({ headers: request.headers });
    redirect(303, '/sign-in');
  },
};

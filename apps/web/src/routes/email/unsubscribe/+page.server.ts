import { fail } from '@sveltejs/kit';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => ({
  hasToken: Boolean(url.searchParams.get('token')),
});

export const actions: Actions = {
  default: async ({ url }) => {
    const { services } = await runtime();
    if (!(await services.alertSettings.unsubscribe(url.searchParams.get('token') ?? ''))) {
      return fail(400, {
        message:
          'This unsubscribe link is not valid. Change your email alerts in your settings instead.',
      });
    }
    return { unsubscribed: true };
  },
};

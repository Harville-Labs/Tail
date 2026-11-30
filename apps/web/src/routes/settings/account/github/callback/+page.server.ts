import { redirect } from '@sveltejs/kit';
import { ServiceError } from '@tail/server';
import { requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { linkedReturn } from '#lib/welcome.ts';
import type { PageServerLoad } from './$types';

/** GitHub sends the browser here after the user signs in to link their account. */
export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) {
    return {
      message:
        url.searchParams.get('error_description') ??
        'GitHub sent no sign-in code back. Press Link with GitHub again.',
    };
  }
  const { services } = await runtime();
  let returnTo: string;
  try {
    ({ returnTo } = await services.accountLinks.finishGitHub(actor, { code, state }));
  } catch (caught) {
    if (caught instanceof ServiceError) return { message: caught.message };
    throw caught;
  }
  redirect(303, linkedReturn(returnTo, url.origin));
};

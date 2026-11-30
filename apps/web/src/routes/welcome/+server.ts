import { redirect } from '@sveltejs/kit';
import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { welcomeNext, welcomeStepPath } from '#lib/welcome.ts';
import type { RequestHandler } from './$types';

/** After sign-in, setup, or joining a project: the link-your-accounts step when it is due. */
export const GET: RequestHandler = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const next = welcomeNext(url);
  const { services } = await runtime();
  const { due } = await orHttpError(services.accountPrompt.status(actor));
  redirect(303, due ? welcomeStepPath(next) : next);
};

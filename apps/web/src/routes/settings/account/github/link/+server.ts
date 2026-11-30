import { redirect } from '@sveltejs/kit';
import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const authorize = await orHttpError(
    services.accountLinks.githubLinkUrl(actor, { returnTo: url.searchParams.get('return') }),
  );
  redirect(303, authorize, { external: [new URL(authorize).origin] });
};

import { json } from '@sveltejs/kit';
import { errorResponse } from '#lib/server/api/http.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

/** People the add-member picker offers, signed in by the session. */
export const GET: RequestHandler = async ({ locals, params, url }) => {
  if (!locals.session) {
    return json(
      { error: { code: 'unauthorized', message: 'Sign in to search people.' } },
      { status: 401 },
    );
  }
  try {
    const { services } = await runtime();
    const { actor } = locals.session;
    const project = await services.projects.getByKey(actor, params.key);
    const candidates = await services.users.searchCandidates(
      actor,
      project.id,
      url.searchParams.get('q') ?? '',
    );
    return json({ candidates });
  } catch (caught) {
    return errorResponse(caught);
  }
};

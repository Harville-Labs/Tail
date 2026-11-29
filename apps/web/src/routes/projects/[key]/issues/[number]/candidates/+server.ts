import { json } from '@sveltejs/kit';
import { errorResponse } from '#lib/server/api/http.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

/** Issues the issue page's pickers offer, signed in by the session. `?scope=project` for a parent. */
export const GET: RequestHandler = async ({ locals, params, url }) => {
  if (!locals.session) {
    return json(
      { error: { code: 'unauthorized', message: 'Sign in to search issues.' } },
      { status: 401 },
    );
  }
  try {
    const { services } = await runtime();
    const { actor } = locals.session;
    const issue = await services.issues.getByKey(actor, `${params.key}-${params.number}`);
    const issues = await services.relations.candidates(actor, issue.id, {
      sameProject: url.searchParams.get('scope') === 'project',
    });
    return json({
      issues: issues.map(({ id, key, title, status }) => ({ id, key, title, status })),
    });
  } catch (caught) {
    return errorResponse(caught);
  }
};

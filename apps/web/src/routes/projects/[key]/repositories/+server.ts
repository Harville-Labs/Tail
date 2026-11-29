import { json } from '@sveltejs/kit';
import { errorResponse } from '#lib/server/api/http.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

/** The project's connected repositories, for the new issue dialog, signed in by the session. */
export const GET: RequestHandler = async ({ locals, params }) => {
  if (!locals.session) {
    return json(
      { error: { code: 'unauthorized', message: 'Sign in to see repositories.' } },
      { status: 401 },
    );
  }
  try {
    const { services } = await runtime();
    const project = await services.projects.getByKey(locals.session.actor, params.key);
    const repositories = await services.repositories.listForProject(
      locals.session.actor,
      project.id,
    );
    return json({ repositories });
  } catch (caught) {
    return errorResponse(caught);
  }
};

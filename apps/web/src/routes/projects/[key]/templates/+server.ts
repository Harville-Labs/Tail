import { json } from '@sveltejs/kit';
import { allowed } from '#lib/access.ts';
import { errorResponse } from '#lib/server/api/http.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

/**
 * What the new issue dialog needs to offer templates for a project: its active templates, and
 * its labels and statuses for the fields a triager may change.
 */
export const GET: RequestHandler = async ({ locals, params }) => {
  if (!locals.session) {
    return json(
      { error: { code: 'unauthorized', message: 'Sign in to see templates.' } },
      { status: 401 },
    );
  }
  try {
    const { actor } = locals.session;
    const { services } = await runtime();
    const project = await services.projects.getByKey(actor, params.key);
    const [templates, labels, statuses] = await Promise.all([
      services.templates.list(actor, project.id),
      services.labels.list(actor, project.id),
      services.statuses.list(actor, project.id),
    ]);
    return json({
      templates,
      labels,
      statuses,
      canTriage: allowed(project.role, 'issue.triage'),
    });
  } catch (caught) {
    return errorResponse(caught);
  }
};

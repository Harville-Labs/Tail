import { json } from '@sveltejs/kit';
import { errorResponse } from '#lib/server/api/http.ts';
import { uploadFrom } from '#lib/server/attachments.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

/** The upload endpoint for the editors, signed in by the browser session. */
export const POST: RequestHandler = async ({ locals, params, request, url }) => {
  if (!locals.session) {
    return json(
      { error: { code: 'unauthorized', message: 'Sign in to attach files.' } },
      { status: 401 },
    );
  }
  if (request.headers.get('origin') !== url.origin) {
    return json(
      { error: { code: 'forbidden', message: 'Uploads must come from Tail itself.' } },
      { status: 403 },
    );
  }
  try {
    const { services } = await runtime();
    const project = await services.projects.getByKey(locals.session.actor, params.key);
    const attachment = await services.attachments.upload(
      locals.session.actor,
      project.id,
      uploadFrom(request, url),
    );
    return json(attachment, { status: 201 });
  } catch (caught) {
    return errorResponse(caught);
  }
};

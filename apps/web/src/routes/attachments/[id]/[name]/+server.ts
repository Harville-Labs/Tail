import { error, redirect } from '@sveltejs/kit';
import { attachmentReader, serveAttachment } from '#lib/server/attachments.ts';
import { asHttpError } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params, request, url }) => {
  const { services } = await runtime();
  const actor = await attachmentReader(locals.session?.actor ?? null, request, services);
  if (!actor) {
    if (request.headers.get('sec-fetch-dest') === 'document') {
      redirect(303, `/sign-in?next=${encodeURIComponent(url.pathname)}`);
    }
    error(404, 'Attachment not found.');
  }
  try {
    return await serveAttachment(await services.attachments.open(actor, params.id), request);
  } catch (caught) {
    asHttpError(caught);
  }
};

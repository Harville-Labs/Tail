import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const state = url.searchParams.get('state') === 'closed' ? 'closed' : 'open';
  const { services } = await runtime();
  const page = await orHttpError(services.issues.list(actor, project.id, { state }));
  return { issues: page.issues, state };
};

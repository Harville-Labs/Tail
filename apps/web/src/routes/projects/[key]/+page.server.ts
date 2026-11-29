import { parseFilters, toListInput } from '#lib/filters.ts';
import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const filters = parseFilters(url.searchParams);
  const { services } = await runtime();
  const page = await orHttpError(
    services.issues.list(actor, project.id, { ...toListInput(filters), limit: 200 }),
  );
  return { issues: page.issues, more: page.nextCursor !== null, filters };
};

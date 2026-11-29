import { error } from '@sveltejs/kit';
import { parseFilters, toListInput } from '#lib/filters.ts';
import { projectKey } from '#lib/live.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

const ISSUE_LIMIT = 200;

function cycleNumber(text: string): number {
  if (!/^[1-9][0-9]{0,8}$/.test(text)) error(404, 'Cycle not found.');
  return Number(text);
}

export const load: PageServerLoad = async ({ depends, locals, params, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  depends(projectKey(project.id));
  const { services } = await runtime();
  const cycle = await orHttpError(
    services.cycles.find(actor, project.id, cycleNumber(params.number)),
  );
  const filters = { ...parseFilters(url.searchParams), cycle: null };
  const input = { ...toListInput({ ...filters, state: 'all' }), cycle: cycle.number };
  const page = await orHttpError(
    services.issues.list(actor, project.id, { ...input, limit: ISSUE_LIMIT }),
  );
  return { cycle, filters, issues: page.issues, more: page.nextCursor !== null };
};

export const actions: Actions = {
  rename: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const values = { name: formText(await request.formData(), 'name') };
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      const cycle = await services.cycles.find(actor, project.id, cycleNumber(params.number));
      await services.cycles.update(actor, cycle.id, values);
    } catch (caught) {
      return failAction(caught, values);
    }
    return { renamed: true };
  },
};

import { fail } from '@sveltejs/kit';
import { IssueId, IssueStatus } from '@tail/domain';
import { ConflictError } from '@tail/server';
import { parseFilters, toListInput } from '#lib/filters.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const filters = { ...parseFilters(url.searchParams), state: 'all' as const };
  const { services } = await runtime();
  const page = await orHttpError(
    services.issues.list(actor, project.id, { ...toListInput(filters), limit: 200 }),
  );
  return { issues: page.issues, more: page.nextCursor !== null, filters };
};

export const actions: Actions = {
  move: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const id = IssueId.safeParse(formText(form, 'id'));
    const status = IssueStatus.safeParse(formText(form, 'status'));
    const version = Number(formText(form, 'version'));
    if (!id.success || !status.success) {
      return fail(400, { message: 'Choose an issue and a status from the board.', values: {} });
    }
    const { services } = await runtime();
    try {
      const updated = await services.issues.update(actor, id.data, {
        version,
        status: status.data,
      });
      return { version: updated.version };
    } catch (caught) {
      if (caught instanceof ConflictError) {
        return fail(409, {
          message: 'Someone changed this issue since you loaded the board.',
          values: {},
        });
      }
      return failAction(caught, {});
    }
  },
};

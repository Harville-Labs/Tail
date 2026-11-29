import { fail } from '@sveltejs/kit';
import { CycleId, IssueId, parseFilters, StatusId, toListInput } from '@tail/domain';
import { ConflictError } from '@tail/server';
import { projectKey } from '#lib/live.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { moreIssues } from '#lib/server/issue-pages.ts';
import { runtime } from '#lib/server/runtime.ts';
import { loadViews, projectOf, viewActions } from '#lib/server/views.ts';
import type { Actions, PageServerLoad } from './$types';

const COLUMN_SIZE = 25;

export const load: PageServerLoad = async ({ depends, locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project, statuses: all } = await parent();
  depends(projectKey(project.id));
  const filters = { ...parseFilters(url.searchParams), state: 'all' as const };
  const statuses = filters.status.length ? all.filter((s) => filters.status.includes(s.id)) : all;
  const input = toListInput(filters);
  const { services } = await runtime();
  const [counts, columns, views] = await orHttpError(
    Promise.all([
      services.issues.countByStatus(actor, project.id, input),
      Promise.all(
        statuses.map(async (status) => ({
          status: status.id,
          page: await services.issues.list(actor, project.id, {
            ...input,
            status: [status.id],
            limit: COLUMN_SIZE,
          }),
        })),
      ),
      loadViews(services, actor, { projectId: project.id, page: 'board' }, url),
    ]),
  );
  const cursors: Partial<Record<string, number | null>> = Object.fromEntries(
    columns.map(({ status, page }) => [status, page.nextCursor]),
  );
  return {
    issues: columns.flatMap(({ page }) => page.issues),
    cursors,
    counts,
    filters,
    ...views,
  };
};

export const actions: Actions = {
  more: (event) => moreIssues(event, COLUMN_SIZE),
  cycle: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const id = IssueId.safeParse(formText(form, 'id'));
    const cycleText = formText(form, 'cycle');
    const cycle = CycleId.safeParse(cycleText);
    const version = Number(formText(form, 'version'));
    if (!id.success || (cycleText !== '' && !cycle.success)) {
      return fail(400, { message: 'Choose an issue and a cycle from the board.', values: {} });
    }
    const { services } = await runtime();
    try {
      const updated = await services.issues.update(actor, id.data, {
        version,
        cycle: cycle.success ? cycle.data : null,
      });
      return { version: updated.version };
    } catch (caught) {
      return failAction(caught, {});
    }
  },
  ...viewActions(async (event) => ({ projectId: await projectOf(event), page: 'board' })),
  move: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const id = IssueId.safeParse(formText(form, 'id'));
    const status = StatusId.safeParse(formText(form, 'status'));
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

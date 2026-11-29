import { error, fail } from '@sveltejs/kit';
import { type IssueFilters, MyIssueView, parseFilters, toListInput } from '@tail/domain';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { loadViews, viewActions } from '#lib/server/views.ts';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 50;

function viewFrom(param: string | undefined): MyIssueView {
  const view = MyIssueView.safeParse(param ?? 'assigned');
  if (!view.success) error(404, 'There is no such My issues tab.');
  return view.data;
}

/**
 * The filters My issues offers: everything but status, assignee, and milestone, which vary by
 * project, and the due date filter and sort.
 */
function filtersFrom(params: URLSearchParams): IssueFilters {
  return {
    ...parseFilters(params),
    status: [],
    assignee: null,
    milestone: null,
    due: null,
    sort: 'number',
  };
}

export const load: PageServerLoad = async ({ locals, params, url }) => {
  const actor = requireSession(locals, url);
  const view = viewFrom(params.view);
  const filters = filtersFrom(url.searchParams);
  const { services } = await runtime();
  const [page, labels, views] = await orHttpError(
    Promise.all([
      services.myIssues.list(actor, { ...toListInput(filters), view, limit: PAGE_SIZE }),
      services.myIssues.labelNames(actor),
      loadViews(services, actor, { projectId: null, page: 'my-issues' }, url),
    ]),
  );
  return {
    view,
    issues: page.issues,
    cursor: page.nextCursor,
    filters,
    labels: labels.map((name) => ({ name })),
    ...views,
  };
};

export const actions: Actions = {
  ...viewActions(async () => ({ projectId: null, page: 'my-issues' })),
  more: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const cursor = formText(form, 'cursor');
    if (!cursor) return fail(400, { message: 'Load more needs a cursor.', values: {} });
    const filters = filtersFrom(new URLSearchParams(formText(form, 'search')));
    const { services } = await runtime();
    try {
      const page = await services.myIssues.list(actor, {
        ...toListInput(filters),
        view: viewFrom(params.view),
        limit: PAGE_SIZE,
        cursor,
      });
      return { issues: page.issues, cursor: page.nextCursor };
    } catch (caught) {
      return failAction(caught, {});
    }
  },
};

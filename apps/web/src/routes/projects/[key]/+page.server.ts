import { parseFilters, toListInput } from '@tail/domain';
import { projectKey } from '#lib/live.ts';
import { totalCount } from '#lib/paging.ts';
import { bulkActions } from '#lib/server/bulk-actions.ts';
import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { moreIssues } from '#lib/server/issue-pages.ts';
import { runtime } from '#lib/server/runtime.ts';
import { loadViews, projectOf, viewActions } from '#lib/server/views.ts';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 50;

export const load: PageServerLoad = async ({ depends, locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  depends(projectKey(project.id));
  const filters = parseFilters(url.searchParams);
  const input = toListInput(filters);
  const { services } = await runtime();
  const [page, counts, views] = await orHttpError(
    Promise.all([
      services.issues.list(actor, project.id, { ...input, limit: PAGE_SIZE }),
      services.issues.countByStatus(actor, project.id, input),
      loadViews(services, actor, { projectId: project.id, page: 'list' }, url),
    ]),
  );
  return {
    issues: page.issues,
    cursor: page.nextCursor,
    total: totalCount(counts),
    filters,
    ...views,
  };
};

export const actions: Actions = {
  more: (event) => moreIssues(event, PAGE_SIZE),
  ...viewActions(async (event) => ({ projectId: await projectOf(event), page: 'list' })),
  ...bulkActions(projectOf),
};

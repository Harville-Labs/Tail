import { parseFilters, toListInput } from '#lib/filters.ts';
import { projectKey } from '#lib/live.ts';
import { totalCount } from '#lib/paging.ts';
import { orHttpError, requireSession } from '#lib/server/guards.ts';
import { moreIssues } from '#lib/server/issue-pages.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 50;

export const load: PageServerLoad = async ({ depends, locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  depends(projectKey(project.id));
  const filters = parseFilters(url.searchParams);
  const input = toListInput(filters);
  const { services } = await runtime();
  const [page, counts] = await orHttpError(
    Promise.all([
      services.issues.list(actor, project.id, { ...input, limit: PAGE_SIZE }),
      services.issues.countByStatus(actor, project.id, input),
    ]),
  );
  return { issues: page.issues, cursor: page.nextCursor, total: totalCount(counts), filters };
};

export const actions: Actions = {
  more: (event) => moreIssues(event, PAGE_SIZE),
};

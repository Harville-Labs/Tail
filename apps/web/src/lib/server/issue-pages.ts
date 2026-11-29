import { fail } from '@sveltejs/kit';
import { parseFilters, toListInput } from '../filters.ts';
import { parseCursor } from '../paging.ts';
import { failAction, formText, requireSession } from './guards.ts';
import { runtime } from './runtime.ts';

type MoreEvent = {
  locals: App.Locals;
  params: { key: string };
  request: Request;
  url: URL;
};

/** The `more` action: the next page of issues matching the posted `search`, below `cursor`. */
export async function moreIssues({ locals, params, request, url }: MoreEvent, limit: number) {
  const actor = requireSession(locals, url);
  const form = await request.formData();
  const cursor = parseCursor(formText(form, 'cursor'));
  if (cursor === null) {
    return fail(400, {
      message: 'Load more needs the number of the last issue shown.',
      values: {},
    });
  }
  const filters = parseFilters(new URLSearchParams(formText(form, 'search')));
  const { services } = await runtime();
  try {
    const project = await services.projects.getByKey(actor, params.key);
    const page = await services.issues.list(actor, project.id, {
      ...toListInput(filters),
      limit,
      cursor,
    });
    return { issues: page.issues, cursor: page.nextCursor };
  } catch (caught) {
    return failAction(caught, {});
  }
}

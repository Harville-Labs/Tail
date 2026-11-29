import { error } from '@sveltejs/kit';
import { ReportName } from '@tail/domain';
import { InvalidInputError, NotFoundError } from '@tail/server';
import { projectKey } from '#lib/live.ts';
import { asHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, locals, params, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  depends(projectKey(project.id));
  const name = ReportName.safeParse(params.report);
  if (!name.success) error(404, 'Report not found.');
  const { services } = await runtime();
  try {
    const report = await services.reports.get(
      actor,
      project.id,
      name.data,
      Object.fromEntries([...url.searchParams].filter(([, value]) => value !== '')),
    );
    return { name: name.data, report, problem: null };
  } catch (caught) {
    if (caught instanceof InvalidInputError || caught instanceof NotFoundError) {
      return { name: name.data, report: null, problem: caught.message };
    }
    asHttpError(caught);
  }
};

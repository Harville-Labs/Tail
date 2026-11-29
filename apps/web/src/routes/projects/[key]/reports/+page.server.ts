import { REPORT_NAMES } from '@tail/domain';
import { ServiceError } from '@tail/server';
import { projectKey } from '#lib/live.ts';
import { requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  depends(projectKey(project.id));
  const { services } = await runtime();
  const reports = await Promise.all(
    REPORT_NAMES.map(async (name) => {
      try {
        const report = await services.reports.get(actor, project.id, name);
        return { name, summary: report.summary, problem: null };
      } catch (caught) {
        if (!(caught instanceof ServiceError)) throw caught;
        return { name, summary: null, problem: caught.message };
      }
    }),
  );
  return { reports };
};

import { error, fail, redirect } from '@sveltejs/kit';
import { MilestoneId, type UserActor } from '@tail/domain';
import type { Services } from '@tail/server';
import { projectKey } from '#lib/live.ts';
import { milestoneInput, milestoneValues, parseMilestoneState } from '#lib/milestone-form.ts';
import { failAction, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

const ISSUE_LIMIT = 200;

function milestoneId(id: string): MilestoneId {
  const parsed = MilestoneId.safeParse(id);
  if (!parsed.success) error(404, 'Milestone not found.');
  return parsed.data;
}

/** The milestone, checked to belong to the project in the URL. */
async function milestoneIn(services: Services, actor: UserActor, key: string, id: string) {
  const [project, milestone] = await Promise.all([
    services.projects.getByKey(actor, key),
    services.milestones.get(actor, milestoneId(id)),
  ]);
  if (milestone.projectId !== project.id) error(404, 'Milestone not found.');
  return { project, milestone };
}

export const load: PageServerLoad = async ({ depends, locals, params, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  depends(projectKey(project.id));
  const { services } = await runtime();
  const { milestone } = await orHttpError(milestoneIn(services, actor, params.key, params.id));
  const page = await orHttpError(
    services.issues.list(actor, project.id, { milestone: milestone.id, limit: ISSUE_LIMIT }),
  );
  return { milestone, issues: page.issues, more: page.nextCursor !== null };
};

export const actions: Actions = {
  update: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const values = milestoneValues(await request.formData());
    const { services } = await runtime();
    try {
      const { milestone } = await milestoneIn(services, actor, params.key, params.id);
      await services.milestones.update(actor, milestone.id, milestoneInput(values));
    } catch (caught) {
      return failAction(caught, values);
    }
    return { updated: true };
  },
  state: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const state = parseMilestoneState(await request.formData());
    if (state === null) return fail(400, { message: 'Choose close or reopen.', values: {} });
    const { services } = await runtime();
    try {
      const { milestone } = await milestoneIn(services, actor, params.key, params.id);
      await services.milestones.update(actor, milestone.id, { state });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { state };
  },
  remove: async ({ locals, params, url }) => {
    const actor = requireSession(locals, url);
    const { services } = await runtime();
    try {
      const { milestone } = await milestoneIn(services, actor, params.key, params.id);
      await services.milestones.remove(actor, milestone.id);
    } catch (caught) {
      return failAction(caught, {});
    }
    redirect(303, `/projects/${params.key}/milestones`);
  },
};

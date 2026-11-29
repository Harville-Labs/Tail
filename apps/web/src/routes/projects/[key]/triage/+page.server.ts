import { fail } from '@sveltejs/kit';
import { IssueId, StatusId, toWorkflow } from '@tail/domain';
import { projectKey } from '#lib/live.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  depends(projectKey(project.id));
  const { services } = await runtime();
  const page = await orHttpError(
    services.issues.list(actor, project.id, { category: ['triage'], limit: 200 }),
  );
  return { issues: page.issues };
};

const DECISIONS = { accept: 'backlog', cancel: 'canceled' } as const;

export const actions: Actions = {
  decide: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const id = IssueId.safeParse(formText(form, 'id'));
    const decision = formText(form, 'decision');
    const undoTo = StatusId.safeParse(formText(form, 'status'));
    const version = Number(formText(form, 'version'));
    const valid = decision in DECISIONS || (decision === 'undo' && undoTo.success);
    if (!id.success || !valid) {
      return fail(400, { message: 'Choose accept or cancel for an issue.', values: {} });
    }
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      const workflow = toWorkflow(await services.statuses.list(actor, project.id));
      const target =
        decision === 'undo' && undoTo.success
          ? undoTo.data
          : workflow.defaults[DECISIONS[decision as keyof typeof DECISIONS]].id;
      const before = await services.issues.get(actor, id.data);
      const issue = await services.issues.update(actor, id.data, { version, status: target });
      return {
        id: issue.id,
        key: issue.key,
        version: issue.version,
        status: issue.status.name,
        previous: before.status.id,
      };
    } catch (caught) {
      return failAction(caught, {});
    }
  },
};

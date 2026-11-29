import { fail } from '@sveltejs/kit';
import { IssueId } from '@tail/domain';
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
    services.issues.list(actor, project.id, { status: ['triage'], limit: 200 }),
  );
  return { issues: page.issues };
};

const DECISIONS = { accept: 'backlog', cancel: 'canceled', undo: 'triage' } as const;

export const actions: Actions = {
  decide: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const id = IssueId.safeParse(formText(form, 'id'));
    const decision = formText(form, 'decision');
    const version = Number(formText(form, 'version'));
    if (!id.success || !(decision in DECISIONS)) {
      return fail(400, { message: 'Choose accept or cancel for an issue.', values: {} });
    }
    const status = DECISIONS[decision as keyof typeof DECISIONS];
    const { services } = await runtime();
    try {
      const issue = await services.issues.update(actor, id.data, { version, status });
      return { id: issue.id, key: issue.key, version: issue.version, status };
    } catch (caught) {
      return failAction(caught, {});
    }
  },
};

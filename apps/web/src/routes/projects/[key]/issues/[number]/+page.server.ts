import { error, fail } from '@sveltejs/kit';
import { parseIssueUpdate } from '#lib/issue-form.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

function issueKey(projectKey: string, number: string): string {
  if (!/^[1-9][0-9]*$/.test(number)) error(404, 'Issue not found.');
  return `${projectKey}-${number}`;
}

export const load: PageServerLoad = async ({ locals, params, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const issue = await orHttpError(
    services.issues.getByKey(actor, issueKey(params.key, params.number)),
  );
  const [comments, events, links, attachments] = await Promise.all([
    orHttpError(services.comments.list(actor, issue.id)),
    orHttpError(services.events.list(actor, issue.id)),
    orHttpError(services.externalLinks.listForIssue(actor, issue.id)),
    orHttpError(services.attachments.list(actor, issue.id)),
  ]);
  return { issue, comments, events, links, attachments };
};

export const actions: Actions = {
  comment: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const body = formText(await request.formData(), 'body');
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      await services.comments.create(actor, issue.id, { body });
    } catch (caught) {
      return failAction(caught, { body });
    }
    return { commented: true };
  },
  update: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const parsed = parseIssueUpdate(await request.formData());
    if (!parsed.ok) return fail(400, { message: parsed.message, values: {} });
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      await services.issues.update(actor, issue.id, parsed.update);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { updated: true };
  },
};

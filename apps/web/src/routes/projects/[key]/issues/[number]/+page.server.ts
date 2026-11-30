import { error, fail, redirect } from '@sveltejs/kit';
import { CommentId, IssueId, RelationSide } from '@tail/domain';
import { parseWatchChoice } from '#lib/alerts.ts';
import { parseIssueUpdate } from '#lib/issue-form.ts';
import { issueKey as liveKey } from '#lib/live.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

function issueKey(projectKey: string, number: string): string {
  if (!/^[1-9][0-9]*$/.test(number)) error(404, 'Issue not found.');
  return `${projectKey}-${number}`;
}

export const load: PageServerLoad = async ({ depends, locals, params, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  const issue = await orHttpError(
    services.issues.getByKey(actor, issueKey(params.key, params.number)),
  );
  depends(liveKey(issue.id));
  const [
    comments,
    events,
    links,
    repositories,
    attachments,
    watch,
    relations,
    deletePlan,
    unlinkedProviders,
    accountHint,
  ] = await Promise.all([
    orHttpError(services.comments.list(actor, issue.id)),
    orHttpError(services.events.list(actor, issue.id)),
    orHttpError(services.externalLinks.listForIssue(actor, issue.id)),
    orHttpError(services.repositories.listForIssue(actor, issue.id)),
    orHttpError(services.attachments.list(actor, issue.id)),
    orHttpError(services.alertSettings.issueWatch(actor, issue.id)),
    orHttpError(services.relations.forIssue(actor, issue.id)),
    orHttpError(services.externalLinks.deletePlan(actor, issue.id)),
    orHttpError(services.accountLinks.unlinkedProviders(actor, issue.id)),
    orHttpError(services.accountPrompt.issueHint(actor, issue.id)),
    services.externalLinks.requestPull(actor, issue.id),
  ]);
  return {
    issue,
    comments,
    events,
    links,
    repositories,
    attachments,
    watch,
    relations,
    deletePlan,
    unlinkedProviders,
    accountHint,
  };
};

/** An issue id from a form field, or a 400 the page shows. */
function issueIdField(form: FormData, name: string) {
  const parsed = IssueId.safeParse(formText(form, name));
  return parsed.success ? parsed.data : null;
}

const PICK_AN_ISSUE = { message: 'Pick an issue from the list.', values: {} };
const NO_COMMENT = { message: 'That comment is gone. Reload the page.', values: {} };

export const actions: Actions = {
  dismissAccountHint: async ({ locals, url }) => {
    const actor = requireSession(locals, url);
    const { services } = await runtime();
    await orHttpError(services.accountPrompt.dismissIssueHint(actor));
    return { accountHintDismissed: true };
  },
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
  editComment: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const id = CommentId.safeParse(formText(form, 'commentId'));
    const body = formText(form, 'body');
    if (!id.success) return fail(400, NO_COMMENT);
    const { services } = await runtime();
    try {
      await services.comments.update(actor, id.data, { body });
    } catch (caught) {
      return failAction(caught, { body });
    }
    return { commentEdited: true };
  },
  deleteComment: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const id = CommentId.safeParse(formText(await request.formData(), 'commentId'));
    if (!id.success) return fail(400, NO_COMMENT);
    const { services } = await runtime();
    try {
      await services.comments.remove(actor, id.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { commentDeleted: true };
  },
  delete: async ({ locals, params, url }) => {
    const actor = requireSession(locals, url);
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      await services.issues.remove(actor, issue.id);
    } catch (caught) {
      return failAction(caught, {});
    }
    redirect(303, `/projects/${params.key}`);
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
  addRepository: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const repository = formText(await request.formData(), 'repository');
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      await services.repositories.addToIssue(actor, issue.id, repository);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { repositoryAdded: true };
  },
  setParent: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const parentId = formText(form, 'parentId') === '' ? null : issueIdField(form, 'parentId');
    if (parentId === null && formText(form, 'parentId') !== '') return fail(400, PICK_AN_ISSUE);
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      await services.relations.setParent(actor, issue.id, { parentId });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { parentSet: true };
  },
  addSubIssue: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const childId = issueIdField(await request.formData(), 'childId');
    if (!childId) return fail(400, PICK_AN_ISSUE);
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      await services.relations.setParent(actor, childId, { parentId: issue.id });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { subIssueAdded: true };
  },
  removeSubIssue: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const childId = issueIdField(await request.formData(), 'childId');
    if (!childId) return fail(400, PICK_AN_ISSUE);
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      const child = await services.issues.get(actor, childId);
      if (child.parent?.id === issue.id) {
        await services.relations.setParent(actor, childId, { parentId: null });
      }
    } catch (caught) {
      return failAction(caught, {});
    }
    return { subIssueRemoved: true };
  },
  createSubIssue: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const title = formText(await request.formData(), 'title').trim();
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      const child = await services.issues.create(actor, issue.projectId, { title });
      await services.relations.setParent(actor, child.id, { parentId: issue.id });
    } catch (caught) {
      return failAction(caught, { title });
    }
    return { subIssueCreated: true };
  },
  relate: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const side = RelationSide.safeParse(formText(form, 'side'));
    const otherId = issueIdField(form, 'otherId');
    if (!side.success || !otherId) return fail(400, PICK_AN_ISSUE);
    const remove = formText(form, 'remove') === '1';
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      const input = { side: side.data, issueId: otherId };
      if (remove) await services.relations.remove(actor, issue.id, input);
      else await services.relations.add(actor, issue.id, input);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { related: true };
  },
  watch: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const subscribed = parseWatchChoice(formText(await request.formData(), 'watch'));
    if (subscribed === undefined) {
      return fail(400, { message: 'Choose Watch, Mute, or the default.', values: {} });
    }
    const { services } = await runtime();
    try {
      const issue = await services.issues.getByKey(actor, issueKey(params.key, params.number));
      await services.alertSettings.setIssueWatch(actor, issue.id, subscribed);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { watched: true };
  },
};

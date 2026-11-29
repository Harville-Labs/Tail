import { fail, redirect } from '@sveltejs/kit';
import { IssueId, issuePath, parseIssueKey } from '@tail/domain';
import { INBOX_KEY } from '#lib/live.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

const SHOWN = 200;

export const load: PageServerLoad = async ({ depends, locals, url }) => {
  const actor = requireSession(locals, url);
  depends(INBOX_KEY);
  const { services } = await runtime();
  const page = await orHttpError(services.inbox.list(actor, { limit: SHOWN }));
  return { entries: page.entries, more: page.nextCursor !== null };
};

function issueId(form: FormData) {
  return IssueId.safeParse(formText(form, 'issueId'));
}

export const actions: Actions = {
  /** Marks the issue's entries read and opens it. */
  open: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const id = issueId(await request.formData());
    if (!id.success) return fail(400, { message: 'Choose an issue to open.', values: {} });
    const { services } = await runtime();
    let key: ReturnType<typeof parseIssueKey>;
    try {
      key = parseIssueKey((await services.issues.get(actor, id.data)).key);
      await services.inbox.markRead(actor, { issueId: id.data });
    } catch (caught) {
      return failAction(caught, {});
    }
    if (!key) return fail(404, { message: 'That issue no longer exists.', values: {} });
    redirect(303, issuePath(key));
  },

  archive: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const id = issueId(await request.formData());
    if (!id.success) return fail(400, { message: 'Choose an issue to archive.', values: {} });
    const { services } = await runtime();
    try {
      await services.inbox.archive(actor, id.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { archived: id.data };
  },

  readAll: async ({ locals, url }) => {
    const actor = requireSession(locals, url);
    const { services } = await runtime();
    try {
      return { marked: await services.inbox.markRead(actor, { all: true }) };
    } catch (caught) {
      return failAction(caught, {});
    }
  },
};

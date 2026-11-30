import { fail, type RequestEvent } from '@sveltejs/kit';
import { BulkActionId, IssueId, type ProjectId } from '@tail/domain';
import { failAction, formText, requireSession } from './guards.ts';
import { runtime } from './runtime.ts';

/** `ids` as a comma-separated list, or `query` for every issue the filters match. */
function target(form: FormData) {
  if (form.has('query')) return { query: formText(form, 'query') };
  const ids = formText(form, 'ids')
    .split(',')
    .flatMap((id) => {
      const parsed = IssueId.safeParse(id.trim());
      return parsed.success ? [parsed.data] : [];
    });
  return { ids };
}

function changesOf(form: FormData): unknown {
  try {
    return JSON.parse(formText(form, 'changes'));
  } catch {
    return {};
  }
}

/** Form actions behind the issue list's bulk action bar and its Undo. */
export function bulkActions(projectOf: (event: RequestEvent) => Promise<ProjectId>) {
  return {
    bulk: async (event: RequestEvent) => {
      const actor = requireSession(event.locals, event.url);
      const form = await event.request.formData();
      const { services } = await runtime();
      try {
        const result = await services.bulk.update(actor, await projectOf(event), {
          ...target(form),
          changes: changesOf(form) as never,
        });
        return { bulk: result };
      } catch (caught) {
        return failAction(caught, {});
      }
    },
    bulkDelete: async (event: RequestEvent) => {
      const actor = requireSession(event.locals, event.url);
      const form = await event.request.formData();
      const { services } = await runtime();
      try {
        return { bulk: await services.bulk.remove(actor, await projectOf(event), target(form)) };
      } catch (caught) {
        return failAction(caught, {});
      }
    },
    deletePlan: async (event: RequestEvent) => {
      const actor = requireSession(event.locals, event.url);
      const form = await event.request.formData();
      const { services } = await runtime();
      try {
        return {
          plan: await services.bulk.deletePlan(actor, await projectOf(event), target(form)),
        };
      } catch (caught) {
        return failAction(caught, {});
      }
    },
    undo: async (event: RequestEvent) => {
      const actor = requireSession(event.locals, event.url);
      const id = BulkActionId.safeParse(formText(await event.request.formData(), 'id'));
      if (!id.success) return fail(400, { message: 'Undo needs a bulk action id.', values: {} });
      const { services } = await runtime();
      try {
        return { bulk: await services.bulk.undo(actor, id.data) };
      } catch (caught) {
        return failAction(caught, {});
      }
    },
  };
}

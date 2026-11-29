import { fail, type RequestEvent } from '@sveltejs/kit';
import { type ProjectId, SavedViewId, VIEW_PARAM, type ViewPage } from '@tail/domain';
import type { SavedView, Services } from '@tail/server';
import { failAction, formText, requireSession } from './guards.ts';
import { runtime } from './runtime.ts';

export type ViewScope = { projectId: ProjectId | null; page: ViewPage };

/** The page's saved views and the one its URL names as active, if the reader can see it. */
export async function loadViews(
  services: Services,
  actor: Parameters<Services['views']['list']>[0],
  scope: ViewScope,
  url: URL,
): Promise<{ views: SavedView[]; activeView: SavedView | null }> {
  const views = await services.views.list(actor, scope);
  const id = url.searchParams.get(VIEW_PARAM);
  return { views, activeView: views.find((v) => v.id === id) ?? null };
}

function viewId(form: FormData) {
  const id = SavedViewId.safeParse(formText(form, 'id'));
  return id.success ? id.data : null;
}

const missing = () => fail(400, { message: 'Choose a view first.', values: {} });

/**
 * Form actions that save, update, rename, share, and delete views, for a page whose views
 * `scope` names. Each answers with the view, so the page can open it.
 */
export function viewActions(scope: (event: RequestEvent) => Promise<ViewScope>) {
  return {
    saveView: async (event: RequestEvent) => {
      const actor = requireSession(event.locals, event.url);
      const form = await event.request.formData();
      const values = { name: formText(form, 'name') };
      const { services } = await runtime();
      try {
        const { projectId, page } = await scope(event);
        const view = await services.views.create(actor, projectId, {
          name: values.name,
          page,
          query: formText(form, 'query'),
          shared: formText(form, 'shared') === 'true',
        });
        return { view };
      } catch (caught) {
        return failAction(caught, values);
      }
    },
    updateView: async (event: RequestEvent) => {
      const actor = requireSession(event.locals, event.url);
      const form = await event.request.formData();
      const id = viewId(form);
      if (!id) return missing();
      const values = { name: formText(form, 'name') };
      const { services } = await runtime();
      try {
        const view = await services.views.update(actor, id, {
          ...(form.has('name') && { name: values.name }),
          ...(form.has('query') && { query: formText(form, 'query') }),
          ...(form.has('shared') && { shared: formText(form, 'shared') === 'true' }),
        });
        return { view };
      } catch (caught) {
        return failAction(caught, values);
      }
    },
    deleteView: async (event: RequestEvent) => {
      const actor = requireSession(event.locals, event.url);
      const id = viewId(await event.request.formData());
      if (!id) return missing();
      const { services } = await runtime();
      try {
        await services.views.remove(actor, id);
        return { deleted: id };
      } catch (caught) {
        return failAction(caught, {});
      }
    },
  };
}

/** The project a project page's action runs in, by the route's `[key]`. */
export async function projectOf(event: RequestEvent): Promise<ProjectId> {
  const actor = requireSession(event.locals, event.url);
  const { services } = await runtime();
  return (await services.projects.getByKey(actor, event.params.key ?? '')).id;
}

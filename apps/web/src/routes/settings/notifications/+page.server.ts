import { fail } from '@sveltejs/kit';
import { AlertDelivery, AlertLevel, ProjectId } from '@tail/domain';
import { parseProjectLevel } from '#lib/alerts.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { settings: await orHttpError(services.alertSettings.get(actor)) };
};

export const actions: Actions = {
  save: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = {
      level: formText(form, 'level'),
      delivery: formText(form, 'delivery'),
      digestHour: formText(form, 'digestHour'),
      timeZone: formText(form, 'timeZone'),
    };
    const level = AlertLevel.safeParse(values.level);
    const delivery = AlertDelivery.safeParse(values.delivery);
    if (!level.success || !delivery.success) {
      return fail(400, { message: 'Choose an alert level and a delivery.', values });
    }
    const { services } = await runtime();
    try {
      await services.alertSettings.update(actor, {
        level: level.data,
        delivery: delivery.data,
        digestHour: values.digestHour,
        timeZone: values.timeZone,
      });
    } catch (caught) {
      return failAction(caught, values);
    }
    return { saved: true };
  },
  projectLevel: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const projectId = ProjectId.safeParse(formText(form, 'projectId'));
    const level = parseProjectLevel(formText(form, 'level'));
    if (!projectId.success || level === undefined) {
      return fail(400, { message: 'Choose a project and a level.', values: {} });
    }
    const { services } = await runtime();
    try {
      await services.alertSettings.setProject(actor, projectId.data, { level });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { projectSaved: true };
  },
  projectWatch: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const projectId = ProjectId.safeParse(formText(form, 'projectId'));
    if (!projectId.success) return fail(400, { message: 'Choose a project.', values: {} });
    const { services } = await runtime();
    try {
      await services.alertSettings.setProject(actor, projectId.data, {
        watching: formText(form, 'watching') === 'on',
      });
    } catch (caught) {
      return failAction(caught, {});
    }
    return { projectSaved: true };
  },
};

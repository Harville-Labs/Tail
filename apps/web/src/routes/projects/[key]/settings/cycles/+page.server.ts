import { failAction, formText, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions } from './$types';

const NUMBERS = ['lengthWeeks', 'startWeekday', 'upcoming', 'cooldownDays'] as const;

export const actions: Actions = {
  default: async ({ locals, params, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = Object.fromEntries(NUMBERS.map((name) => [name, formText(form, name)]));
    const input = {
      enabled: formText(form, 'enabled') === 'on',
      ...Object.fromEntries(NUMBERS.map((name) => [name, Number(values[name] || Number.NaN)])),
    };
    const { services } = await runtime();
    try {
      const project = await services.projects.getByKey(actor, params.key);
      await services.cycles.updateSettings(actor, project.id, input);
    } catch (caught) {
      return failAction(caught, values);
    }
    return { saved: true };
  },
};

import { fail } from '@sveltejs/kit';
import { IntakeKeyId, LabelId } from '@tail/domain';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const { services } = await runtime();
  return {
    keys: await orHttpError(services.intakeKeys.list(actor, project.id)),
    origin: url.origin,
  };
};

async function context(locals: App.Locals, url: URL, key: string) {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { actor, services, project: await services.projects.getByKey(actor, key) };
}

export const actions: Actions = {
  create: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const values = { name: formText(form, 'name'), origins: formText(form, 'origins') };
    const allowedOrigins = values.origins
      .split(/[\s,]+/)
      .map((o) => o.trim())
      .filter(Boolean);
    const labelIds = form.getAll('labelIds').map((v) => LabelId.safeParse(v));
    if (labelIds.some((r) => !r.success)) {
      return fail(400, { message: 'Choose default labels from the list.', values });
    }
    try {
      const ctx = await context(locals, url, params.key);
      const created = await ctx.services.intakeKeys.create(ctx.actor, ctx.project.id, {
        name: values.name,
        allowedOrigins,
        defaultLabelIds: labelIds.flatMap((r) => (r.success ? [r.data] : [])),
      });
      return { created: { name: created.name, publicKey: created.publicKey } };
    } catch (caught) {
      return failAction(caught, values);
    }
  },
  revoke: async ({ locals, params, request, url }) => {
    const id = IntakeKeyId.safeParse(formText(await request.formData(), 'id'));
    if (!id.success) return fail(400, { message: 'Choose a key to revoke.', values: {} });
    try {
      const ctx = await context(locals, url, params.key);
      await ctx.services.intakeKeys.revoke(ctx.actor, ctx.project.id, id.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { revoked: true };
  },
};

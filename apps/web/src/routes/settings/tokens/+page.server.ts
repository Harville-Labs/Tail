import { fail } from '@sveltejs/kit';
import { ApiTokenId } from '@tail/domain';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import { tokenExpiresAt } from '#lib/token-snippets.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { tokens: await orHttpError(services.apiTokens.list(actor)), origin: url.origin };
};

const SCOPES = { read: ['read'], write: ['read', 'write'] } as const;

export const actions: Actions = {
  create: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const form = await request.formData();
    const values = {
      name: formText(form, 'name'),
      scope: formText(form, 'scope'),
      expires: formText(form, 'expires'),
    };
    if (values.scope !== 'read' && values.scope !== 'write') {
      return fail(400, { message: 'Choose read only or read and write.', values });
    }
    const expiresAt = tokenExpiresAt(values.expires || 'never', new Date());
    if (expiresAt === undefined) {
      return fail(400, { message: 'Choose when the token expires.', values });
    }
    const { services } = await runtime();
    try {
      const { token, record } = await services.apiTokens.create(actor, {
        name: values.name,
        scopes: [...SCOPES[values.scope]],
        expiresAt,
      });
      return { created: { token, name: record.name, id: record.id } };
    } catch (caught) {
      return failAction(caught, values);
    }
  },
  revoke: async ({ locals, request, url }) => {
    const actor = requireSession(locals, url);
    const id = ApiTokenId.safeParse(formText(await request.formData(), 'id'));
    if (!id.success) return fail(400, { message: 'Choose a token to revoke.', values: {} });
    const { services } = await runtime();
    try {
      await services.apiTokens.revoke(actor, id.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { revoked: true };
  },
};

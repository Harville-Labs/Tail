import { fail } from '@sveltejs/kit';
import { ProjectInviteId, ProjectRole, UserId } from '@tail/domain';
import { allowed } from '#lib/access.ts';
import { failAction, formText, orHttpError, requireSession } from '#lib/server/guards.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, parent, url }) => {
  const actor = requireSession(locals, url);
  const { project } = await parent();
  const { config, services } = await runtime();
  const invites = allowed(project.role, 'member.manage')
    ? await orHttpError(services.invites.list(actor, project.id))
    : [];
  return { invites, mailEnabled: config.mail !== null };
};

async function project(locals: App.Locals, url: URL, key: string) {
  const actor = requireSession(locals, url);
  const { services } = await runtime();
  return { actor, services, project: await services.projects.getByKey(actor, key) };
}

export const actions: Actions = {
  add: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const values = { email: formText(form, 'email'), role: formText(form, 'role') };
    const role = ProjectRole.safeParse(values.role);
    if (!role.success) return fail(400, { message: 'Choose a role from the list.', values });
    try {
      const ctx = await project(locals, url, params.key);
      const result = await ctx.services.invites.addOrInvite(ctx.actor, ctx.project.id, {
        email: values.email,
        role: role.data,
      });
      return result.kind === 'invited' ? { invited: result.invite.email } : { added: values.email };
    } catch (caught) {
      return failAction(caught, values);
    }
  },
  revokeInvite: async ({ locals, params, request, url }) => {
    const inviteId = ProjectInviteId.safeParse(formText(await request.formData(), 'inviteId'));
    if (!inviteId.success) return fail(400, { message: 'Choose an invite to revoke.', values: {} });
    try {
      const ctx = await project(locals, url, params.key);
      await ctx.services.invites.revoke(ctx.actor, ctx.project.id, inviteId.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { revoked: true };
  },
  role: async ({ locals, params, request, url }) => {
    const form = await request.formData();
    const userId = UserId.safeParse(formText(form, 'userId'));
    const role = ProjectRole.safeParse(formText(form, 'role'));
    if (!userId.success || !role.success) {
      return fail(400, { message: 'Choose a member and a role.', values: {} });
    }
    try {
      const ctx = await project(locals, url, params.key);
      await ctx.services.memberships.changeRole(ctx.actor, ctx.project.id, userId.data, role.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { changed: true };
  },
  remove: async ({ locals, params, request, url }) => {
    const userId = UserId.safeParse(formText(await request.formData(), 'userId'));
    if (!userId.success) return fail(400, { message: 'Choose a member to remove.', values: {} });
    try {
      const ctx = await project(locals, url, params.key);
      await ctx.services.memberships.remove(ctx.actor, ctx.project.id, userId.data);
    } catch (caught) {
      return failAction(caught, {});
    }
    return { removed: true };
  },
};

import { runtime } from '#lib/server/runtime.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
  const session = locals.session;
  if (!session) return { user: null, projects: [] };
  const { services } = await runtime();
  const projects = await services.projects.list(session.actor);
  return {
    user: {
      id: session.actor.userId,
      name: session.name,
      email: session.email,
      isAdmin: session.actor.instanceRole === 'admin',
    },
    projects: projects.map((p) => ({ key: p.key, name: p.name, role: p.role })),
    attachmentMaxBytes: services.attachments.maxBytes,
  };
};

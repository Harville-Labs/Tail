import { INBOX_KEY } from '#lib/live.ts';
import { runtime } from '#lib/server/runtime.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ depends, locals }) => {
  const session = locals.session;
  if (!session) return { user: null, projects: [], unread: 0 };
  depends(INBOX_KEY);
  const { services } = await runtime();
  const [projects, unread] = await Promise.all([
    services.projects.list(session.actor),
    services.inbox.unreadCount(session.actor),
  ]);
  return {
    user: {
      id: session.actor.userId,
      name: session.name,
      email: session.email,
      isAdmin: session.actor.instanceRole === 'admin',
    },
    projects: projects.map((p) => ({ key: p.key, name: p.name, role: p.role })),
    unread,
    attachmentMaxBytes: services.attachments.maxBytes,
  };
};

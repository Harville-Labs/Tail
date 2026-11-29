import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { actorForSession } from '@tail/server';
import { svelteKitHandler } from 'better-auth/svelte-kit';
import { stampClientAddress } from '#lib/server/client-address.ts';
import { crossSiteFormForbidden } from '#lib/server/csrf.ts';
import { runtime } from '#lib/server/runtime.ts';
import { building } from '$app/env';

export const init: ServerInit = async () => {
  await runtime();
};

export const handle: Handle = async ({ event, resolve }) => {
  if (building || event.url.pathname === '/healthz') return resolve(event);
  if (crossSiteFormForbidden(event.request, event.url)) {
    return new Response(`Cross-site ${event.request.method} form submissions are forbidden`, {
      status: 403,
    });
  }
  const { auth, db, config } = await runtime();
  stampClientAddress(event.request.headers, config.trustedProxyHeader, () =>
    event.getClientAddress(),
  );
  event.locals.session = await actorForSession(auth, db, event.request.headers);
  return svelteKitHandler({ event, resolve, auth, building });
};

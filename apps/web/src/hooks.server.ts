import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { actorForSession } from '@tail/server';
import { svelteKitHandler } from 'better-auth/svelte-kit';
import { runtime } from '#lib/server/runtime.ts';
import { building } from '$app/env';

export const init: ServerInit = async () => {
  await runtime();
};

export const handle: Handle = async ({ event, resolve }) => {
  if (building || event.url.pathname === '/healthz') return resolve(event);
  const { auth, db } = await runtime();
  event.locals.session = await actorForSession(auth, db, event.request.headers);
  return svelteKitHandler({ event, resolve, auth, building });
};

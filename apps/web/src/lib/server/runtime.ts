import { getConfig, type Runtime, startRuntime } from '@tail/server';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { building } from '$app/env';
import { getRequestEvent } from '$app/server';

let started: Promise<Runtime> | undefined;

/** The web process's one runtime: database pool, job queue, services, and auth. */
export function runtime(): Promise<Runtime> {
  if (building) throw new Error('The runtime is not available while building.');
  started ??= startRuntime({
    config: getConfig(),
    role: 'web',
    authPlugins: [sveltekitCookies(getRequestEvent)],
    onError: (error) => console.error('web: job queue error:', error.message),
  });
  return started;
}

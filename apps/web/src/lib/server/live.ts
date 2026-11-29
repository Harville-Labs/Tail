import { createLiveHub, type LiveHub, listenForChanges } from '@tail/server';
import { runtime } from './runtime.ts';

let started: Promise<LiveHub> | undefined;

async function start(): Promise<LiveHub> {
  const { config, services } = await runtime();
  const hub = createLiveHub({
    listen: (handlers) => listenForChanges(config.listenUrl, handlers),
    canWatch: (actor, projectId) => services.live.canWatch(actor, projectId),
    onError: (error) =>
      console.error('web: live updates error:', error instanceof Error ? error.message : error),
  });
  await hub.ready;
  const stop = () => void hub.close();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  return hub;
}

/** The web process's one change feed: a single LISTEN connection shared by every open page. */
export function liveHub(): Promise<LiveHub> {
  started ??= start().catch((error: unknown) => {
    started = undefined;
    throw error;
  });
  return started;
}

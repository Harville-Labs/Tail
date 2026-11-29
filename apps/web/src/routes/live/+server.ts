import { liveHub } from '#lib/server/live.ts';
import { HEARTBEAT, sseEvent } from '#lib/server/sse.ts';
import type { RequestHandler } from './$types';

const HEARTBEAT_MS = 25_000;

/**
 * Streams changes to issues in the projects the signed-in user may read, as server-sent events:
 * `ready` once connected, then `change` with a project and issue id, or `resync` when changes
 * may have been missed.
 */
export const GET: RequestHandler = async ({ locals, request }) => {
  if (!locals.session) return new Response('Sign in to receive live updates.', { status: 401 });
  let hub: Awaited<ReturnType<typeof liveHub>>;
  try {
    hub = await liveHub();
  } catch {
    return new Response('Live updates are unavailable right now. Retry shortly.', {
      status: 503,
      headers: { 'retry-after': '5' },
    });
  }
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let open = true;

  const write = (text: string) => {
    if (!open) return;
    try {
      controller?.enqueue(encoder.encode(text));
    } catch {
      end();
    }
  };
  const subscription = hub.subscribe(locals.session.actor, {
    send: (message) => write(sseEvent(message)),
    end: () => end(),
  });
  if (!subscription) {
    return new Response('Too many open Tail tabs for live updates. Close one and reload.', {
      status: 429,
      headers: { 'retry-after': '30' },
    });
  }

  function end() {
    if (!open) return;
    open = false;
    clearInterval(heartbeat);
    subscription?.close();
    request.signal.removeEventListener('abort', end);
    try {
      controller?.close();
    } catch {
      controller = undefined;
    }
  }

  request.signal.addEventListener('abort', end);
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      write(sseEvent({ kind: 'ready' }));
      heartbeat = setInterval(() => write(HEARTBEAT), HEARTBEAT_MS);
    },
    cancel: end,
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  });
};

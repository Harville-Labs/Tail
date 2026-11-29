/** Serves `GET /healthz`: 200 while `healthy()` holds, 503 when it does not. */
export function serveHealth(options: { port: number; healthy: () => Promise<boolean> }) {
  return Bun.serve({
    port: options.port,
    routes: {
      '/healthz': async () =>
        (await options.healthy())
          ? Response.json({ status: 'ok' })
          : Response.json({ status: 'unavailable', reason: 'database' }, { status: 503 }),
    },
    fetch: () => new Response('Not found', { status: 404 }),
  });
}

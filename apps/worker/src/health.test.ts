import { afterEach, describe, expect, test } from 'bun:test';
import { serveHealth } from './health.ts';

describe('serveHealth', () => {
  let server: ReturnType<typeof serveHealth> | undefined;
  afterEach(() => server?.stop(true));

  test('answers 200 while the runtime is healthy and 503 once it is not', async () => {
    let healthy = true;
    server = serveHealth({ port: 0, healthy: async () => healthy });
    const ok = await fetch(new URL('/healthz', server.url));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok' });

    healthy = false;
    const down = await fetch(new URL('/healthz', server.url));
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ status: 'unavailable', reason: 'database' });
  });

  test('answers 404 for any other path', async () => {
    server = serveHealth({ port: 0, healthy: async () => true });
    expect((await fetch(new URL('/', server.url))).status).toBe(404);
  });
});

import type { Exchange } from '../src/providers/replay.ts';

export type RecorderOptions = {
  keptHeaders: readonly string[];
  scrub: (text: string) => string;
  anonymize?: (body: unknown) => unknown;
};

/** A `fetch` that calls the real API and keeps each exchange, scrubbed, for replay tests. */
export function recordingFetch(options: RecorderOptions) {
  const exchanges: Exchange[] = [];
  const anonymize = options.anonymize ?? ((body: unknown) => body);
  const recording: typeof fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      const request =
        input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      const body = request.body ? await request.clone().text() : null;
      const response = await fetch(request);
      const text = await response.clone().text();
      const headers: Record<string, string> = {};
      for (const name of options.keptHeaders) {
        const value = response.headers.get(name);
        if (value) headers[name] = options.scrub(value);
      }
      const url = new URL(request.url);
      exchanges.push({
        method: request.method,
        path: options.scrub(url.pathname + url.search),
        requestBody: body ? JSON.parse(body) : null,
        status: response.status,
        headers,
        body: text ? anonymize(JSON.parse(options.scrub(text))) : null,
      });
      return response;
    },
    { preconnect: fetch.preconnect },
  );
  return { fetch: recording, exchanges };
}

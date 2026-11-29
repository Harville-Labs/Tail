export type DiscordCall = { method: string; path: string; body: unknown };

const json = (body: unknown, status = 200) => Response.json(body, { status });
const unknownMessage = () => json({ message: 'Unknown Message', code: 10008 }, 404);

/**
 * A recording stand-in for Discord's webhook and command APIs, for tests and local runs.
 * Messages live in memory, so editing a deleted message fails like Discord does.
 */
export function fakeDiscord(options: { apiUrl?: string } = {}) {
  const apiUrl = options.apiUrl ?? 'https://discord.test/api/v10/';
  const calls: DiscordCall[] = [];
  const messages = new Map<string, unknown>();
  let next = 1n;

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const base = new URL(apiUrl);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
      return json({ message: '404: Not Found', code: 0 }, 404);
    }
    const path = url.pathname.slice(base.pathname.length);
    const text = await request.text();
    const body = text ? JSON.parse(text) : null;
    calls.push({ method: request.method, path: `${path}${url.search}`, body });

    const webhook = /^webhooks\/(\d+)\/([\w-]+)$/.exec(path);
    if (webhook && request.method === 'POST') {
      if (url.searchParams.get('wait') !== 'true') return new Response(null, { status: 204 });
      const id = String(1_300_000_000_000_000_000n + next++);
      messages.set(id, body);
      return json({ id, channel_id: '1200000000000000001', webhook_id: webhook[1], ...body });
    }
    const message = /^webhooks\/(\d+)\/([\w-]+)\/messages\/(\d+)$/.exec(path);
    if (message?.[3] && request.method === 'PATCH') {
      if (!messages.has(message[3])) return unknownMessage();
      messages.set(message[3], body);
      return json({ id: message[3], ...body });
    }
    const commands = /^applications\/(\d+)\/commands$/.exec(path);
    if (commands && request.method === 'PUT') {
      if (!request.headers.get('authorization')?.startsWith('Bot ')) {
        return json({ message: '401: Unauthorized', code: 0 }, 401);
      }
      return json(
        (body as { name: string }[]).map((command, i) => ({ id: String(i + 1), ...command })),
      );
    }
    return json({ message: '404: Not Found', code: 0 }, 404);
  }

  return {
    apiUrl,
    calls,
    messages,
    handle,
    fetch: ((input: string | URL, init?: RequestInit) =>
      handle(new Request(String(input), init))) as typeof fetch,
    named(method: string) {
      return calls.filter((c) => c.method === method);
    },
  };
}

export type FakeDiscord = ReturnType<typeof fakeDiscord>;

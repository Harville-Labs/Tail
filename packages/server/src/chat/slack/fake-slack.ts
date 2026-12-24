import type { FetchFunction } from "@slack/web-api";

export type SlackCall = { method: string; token: string | null; args: Record<string, unknown> };

type SlackUser = { email: string; confirmed: boolean; name?: string };

const JSON_ARGS = new Set(["blocks", "view"]);

function parseArgs(body: string): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [key, value] of new URLSearchParams(body)) {
    args[key] = JSON_ARGS.has(key) ? JSON.parse(value) : value;
  }
  return args;
}

const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

/**
 * A recording stand-in for the Slack Web API and response URLs, for tests and local runs.
 * Messages live in memory, so `chat.update` of an unknown ts fails like Slack does.
 */
export function fakeSlack(options: { apiUrl?: string } = {}) {
  const apiUrl = options.apiUrl ?? "https://slack.test/api/";
  const calls: SlackCall[] = [];
  const messages = new Map<string, Record<string, unknown>>();
  const users = new Map<string, SlackUser>();
  let nextTs = 1;

  function call(method: string, token: string | null, args: Record<string, unknown>): unknown {
    switch (method) {
      case "chat.postMessage": {
        const ts = `${1700000000 + nextTs++}.000100`;
        messages.set(ts, args);
        return { ok: true, channel: args.channel, ts };
      }
      case "chat.update": {
        const ts = String(args.ts);
        if (!messages.has(ts)) return { ok: false, error: "message_not_found" };
        messages.set(ts, args);
        return { ok: true, channel: args.channel, ts };
      }
      case "users.info": {
        const found = users.get(String(args.user));
        if (!found) return { ok: false, error: "user_not_found" };
        return {
          ok: true,
          user: {
            id: args.user,
            name: found.name ?? "someone",
            is_email_confirmed: found.confirmed,
            profile: { email: found.email, display_name: found.name ?? "someone" },
          },
        };
      }
      case "views.open":
        return { ok: true, view: { id: "V1" } };
      case "oauth.v2.access":
        return args.code === "good-code"
          ? { ok: true, access_token: "xoxb-fake", team: { id: "T0FAKE", name: "Fake Team" } }
          : { ok: false, error: "invalid_code" };
      default:
        return token ? { ok: true } : { ok: false, error: "not_authed" };
    }
  }

  function handle(url: string, body: string, headers: Headers): Response {
    if (!url.startsWith(apiUrl)) {
      calls.push({ method: "response_url", token: null, args: { url, ...JSON.parse(body) } });
      return new Response("ok");
    }
    const method = url.slice(apiUrl.length);
    const token = headers.get("authorization")?.replace(/^Bearer /, "") ?? null;
    const args = parseArgs(body);
    calls.push({ method, token, args });
    return reply(call(method, token, args));
  }

  const fetch: FetchFunction = async (url, init) =>
    handle(
      String(url),
      typeof init?.body === "string" ? init.body : "",
      new Headers(init?.headers),
    );

  const globalFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request =
      input instanceof Request ? new Request(input, init) : new Request(String(input), init);
    return handle(request.url, await request.text(), request.headers);
  };

  return {
    apiUrl,
    calls,
    messages,
    fetch,
    /** The same fake in the shape of the global `fetch`, for code that posts to response URLs. */
    globalFetch: Object.assign(globalFetch, { preconnect: globalThis.fetch.preconnect }),
    handle,
    /** A Slack user users.info will describe. */
    addUser(id: string, user: SlackUser) {
      users.set(id, user);
    },
    named(method: string) {
      return calls.filter((c) => c.method === method);
    },
  };
}

export type FakeSlack = ReturnType<typeof fakeSlack>;

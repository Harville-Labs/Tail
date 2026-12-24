import { createGitHubProvider } from "./github.ts";
import type { GitHubAppClient } from "./github-app.ts";
import { APP_EVENTS } from "./github-app-manifest.ts";

export type Exchange = {
  method: string;
  path: string;
  requestBody: unknown;
  status: number;
  headers: Record<string, string>;
  body: unknown;
};

/**
 * A `fetch` that answers from recorded exchanges in order and fails on any request it does
 * not expect, so provider tests never reach the network.
 */
export function replayFetch(exchanges: readonly Exchange[]) {
  const queue = [...exchanges];
  const sent: {
    method: string;
    path: string;
    body: unknown;
    authorization: string | null;
    version: string | null;
    ifNoneMatch: string | null;
  }[] = [];
  const replay = async (input: string | URL | Request, init?: RequestInit) => {
    const request =
      input instanceof Request ? new Request(input, init) : new Request(String(input), init);
    const url = new URL(request.url);
    const path = url.pathname + url.search;
    const next = queue.shift();
    if (!next || next.method !== request.method || next.path !== path) {
      throw new Error(
        `Unexpected ${request.method} ${path}; expected ${next?.method} ${next?.path}`,
      );
    }
    const text = request.body ? await request.text() : "";
    sent.push({
      method: request.method,
      path,
      body: text ? JSON.parse(text) : null,
      authorization: request.headers.get("authorization"),
      version: request.headers.get("x-github-api-version"),
      ifNoneMatch: request.headers.get("if-none-match"),
    });
    return new Response(next.body === null ? null : JSON.stringify(next.body), {
      status: next.status,
      headers: next.headers,
    });
  };
  return {
    fetch: Object.assign(replay, { preconnect: fetch.preconnect }) as typeof fetch,
    sent,
    remaining: () => queue.length,
  };
}

/**
 * A GitHub App client for provider tests: a fixed installation token and app, and a webhook
 * config the test can set, so the replayed exchanges hold only the repository calls.
 */
export function stubGitHubApp(
  options: {
    token?: string;
    secret?: string;
    webhook?: { url: string | null; lastStatus: number | null };
  } = {},
): GitHubAppClient {
  const credentials = {
    apiUrl: "https://api.github.com",
    webUrl: "https://github.com",
    appId: 1,
    slug: "tail-test",
    privateKey: "unused",
    webhookSecret: options.secret ?? "app-secret",
  };
  return {
    credentials: async () => credentials,
    installationToken: async () => options.token ?? "ghs_installation",
    forget: () => {},
    cachedToken: () => options.token ?? "ghs_installation",
    installation: async () => null,
    repositories: async () => [],
    app: async () => ({ slug: "tail-test", owner: null, events: [...APP_EVENTS] }),
    webhook: async () => options.webhook ?? { url: null, lastStatus: null },
  };
}

/** The GitHub provider, answered from `steps` as `replayFetch` does. */
export function replayGitHub(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return {
    ...replay,
    provider: createGitHubProvider({ fetch: replay.fetch, app: stubGitHubApp() }),
  };
}

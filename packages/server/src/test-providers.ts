import type { SecretBox } from './crypto.ts';
import type { Database } from './db/client.ts';
import { createGitHubAppClient } from './providers/github-app.ts';
import { createProviders } from './providers/registry.ts';
import { loadGitHubAppCredentials } from './services/github-app-model.ts';

/** The `fetch` services get in tests unless a test passes its own: tests never reach the network. */
const offline = Object.assign(
  async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    throw new Error(`Tests may not reach the network; pass useTestDatabase a fetch for ${url}.`);
  },
  { preconnect: fetch.preconnect },
) as typeof fetch;

/**
 * The provider side of the services for tests: real providers and the GitHub App client, sending
 * through `testFetch`, which by default refuses every request.
 */
export function providerDeps(db: Database, secrets: SecretBox, testFetch: typeof fetch = offline) {
  const github = createGitHubAppClient({
    fetch: testFetch,
    load: () => loadGitHubAppCredentials(db, secrets),
  });
  return {
    fetch: testFetch,
    github,
    providers: createProviders({ fetch: testFetch, githubApp: github }),
  };
}

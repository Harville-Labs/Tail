import { createGitHubProvider } from './github.ts';
import type { GitHubAppClient } from './github-app.ts';
import { createGitLabProvider } from './gitlab.ts';
import type { IssueProvider, ProviderKind } from './types.ts';

export type ProviderRegistry = { get(kind: ProviderKind): IssueProvider };

export function providerRegistry(
  providers: Partial<Record<ProviderKind, IssueProvider>>,
): ProviderRegistry {
  return {
    get(kind) {
      const provider = providers[kind];
      if (!provider) throw new Error(`Tail has no ${kind} provider yet.`);
      return provider;
    },
  };
}

export function createProviders(options: {
  fetch: typeof fetch;
  githubApp: GitHubAppClient;
}): ProviderRegistry {
  return providerRegistry({
    github: createGitHubProvider({ fetch: options.fetch, app: options.githubApp }),
    gitlab: createGitLabProvider(options),
  });
}

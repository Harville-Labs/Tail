/**
 * Records the GitHub pull request exchanges the provider tests replay. Run it against a
 * throwaway repository you own that has a merged pull request and an open one; it only reads.
 *
 *   gh auth token | bun packages/server/scripts/record-github-pulls.ts owner/repo <merged> <open>
 */
import { writeFile } from 'node:fs/promises';
import { createGitHubProvider } from '../src/providers/github.ts';
import { recordingFetch } from './recorder.ts';

const [repo, merged, open] = process.argv.slice(2);
if (!repo?.includes('/') || !merged || !open) {
  throw new Error('Pass the repository as owner/name, then a merged and an open pull request.');
}
const owner = repo.split('/')[0] ?? '';
const token = (await new Response(Bun.stdin.stream()).text()).trim();
if (!token) throw new Error('Pipe a GitHub token on stdin, for example `gh auth token |`.');

const { fetch: recording, exchanges } = recordingFetch({
  keptHeaders: ['content-type', 'link', 'x-ratelimit-remaining', 'x-ratelimit-reset'],
  scrub: (text) =>
    text
      .replaceAll(repo, 'acme/app')
      .replaceAll(owner, 'acme')
      .replace(/"node_id":"[^"]+"/g, '"node_id":"X"'),
});

const github = createGitHubProvider({ fetch: recording });
const connection = { baseUrl: 'https://api.github.com', repo, token };
await github.getPullRequest({ connection, externalId: merged });
await github.getPullRequest({ connection, externalId: open });
const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
for await (const _ of github.listPullRequestsUpdatedSince({ connection, since })) {
}
await github.getPullRequest({ connection, externalId: '999999' });

const out = new URL('../src/providers/fixtures/github-pulls.json', import.meta.url);
await writeFile(out, `${JSON.stringify(exchanges, null, 2)}\n`);
console.info(`Recorded ${exchanges.length} exchanges to ${out.pathname}`);

/**
 * Records the GitHub exchanges the recovery tests replay: a listing, the same listing again
 * answered 304 Not Modified through the ETag, the newest issues, the repository, its webhooks,
 * and a repository that does not exist. It only reads.
 *
 *   gh auth token | bun packages/server/scripts/record-github-recovery.ts owner/repo
 */
import { writeFile } from "node:fs/promises";
import { createGitHubProvider } from "../src/providers/github.ts";
import { meteredFetch } from "../src/providers/metered-fetch.ts";
import { expectRefusal, recordingFetch } from "./recorder.ts";

const repo = process.argv[2];
if (!repo?.includes("/")) throw new Error("Pass the repository as owner/name.");
const owner = repo.split("/")[0] ?? "";
const token = (await new Response(Bun.stdin.stream()).text()).trim();
if (!token) throw new Error("Pipe a GitHub token on stdin, for example `gh auth token |`.");

const KEPT_HEADERS = [
  "content-type",
  "etag",
  "link",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-ratelimit-resource",
];

const scrub = (text: string) =>
  text
    .replaceAll(repo, "acme/app")
    .replaceAll(owner, "acme")
    .replace(/"node_id":"[^"]+"/g, '"node_id":"X"');

const { fetch: recording, exchanges } = recordingFetch({ keptHeaders: KEPT_HEADERS, scrub });
const github = createGitHubProvider({ fetch: meteredFetch({ fetch: recording }).fetch });
const connection = { baseUrl: "https://api.github.com", repo, token };
const since = new Date("2026-11-29T10:24:56Z");

await github.listIssuePage({ connection, since, page: 1, openOnly: false });
await github.listIssuePage({ connection, since, page: 1, openOnly: false });
await github.listRecentIssues({ connection });
await github.checkRepository({ connection });
await github.getWebhookStatus({ connection, url: "https://tail.example/webhooks/github/x" });
await github
  .checkRepository({ connection: { ...connection, repo: `${owner}/no-such-repository-tail` } })
  .catch(expectRefusal);

const out = new URL("../src/providers/fixtures/github-recovery.json", import.meta.url);
await writeFile(out, `${JSON.stringify(exchanges, null, 2)}\n`);
console.info(`Recorded ${exchanges.length} exchanges to ${out.pathname}`);

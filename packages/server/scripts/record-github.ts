/**
 * Records the GitHub REST exchanges the provider tests replay. Run it against a throwaway
 * repository you own; it creates and closes one issue there. GitHub's issue listing lags new
 * issues by a few seconds, so the script waits before listing.
 *
 *   gh auth token | bun packages/server/scripts/record-github.ts owner/repo
 */
import { writeFile } from "node:fs/promises";
import { createGitHubProvider } from "../src/providers/github.ts";
import { expectRefusal, recordingFetch } from "./recorder.ts";

const repo = process.argv[2];
if (!repo?.includes("/")) throw new Error("Pass the repository as owner/name.");
const owner = repo.split("/")[0] ?? "";
const token = (await new Response(Bun.stdin.stream()).text()).trim();
if (!token) throw new Error("Pipe a GitHub token on stdin, for example `gh auth token |`.");

const KEPT_HEADERS = ["content-type", "link", "x-ratelimit-remaining", "x-ratelimit-reset"];

const scrub = (text: string) =>
  text
    .replaceAll(repo, "acme/app")
    .replaceAll(owner, "acme")
    .replace(/"node_id":"[^"]+"/g, '"node_id":"X"');

const { fetch: recording, exchanges } = recordingFetch({
  keptHeaders: KEPT_HEADERS,
  scrub,
});

const github = createGitHubProvider({ fetch: recording });
const connection = { baseUrl: "https://api.github.com", repo, token };
const created = await github.createIssue({
  connection,
  tailId: crypto.randomUUID(),
  copies: [],
  fields: { title: "Recorded issue", body: "Steps to reproduce", state: "open", labels: ["bug"] },
});
await github.updateIssue({
  connection,
  externalId: created.externalId,
  patch: { title: "Recorded issue, edited", state: "closed", labels: ["bug", "ui"] },
  copies: [],
});
await github.getIssue({ connection, externalId: created.externalId });
await github.createComment({
  connection,
  issueExternalId: created.externalId,
  body: "Me too",
  tailId: crypto.randomUUID(),
});
await github.listComments({ connection, issueExternalId: created.externalId });
await Bun.sleep(15_000);
await github.listIssuePage({ connection, since: null, page: 1, openOnly: false });
await github.getIssue({ connection, externalId: "999999" });
await github
  .getIssue({ connection: { ...connection, token: "github_pat_revoked" }, externalId: "1" })
  .catch(expectRefusal);

const out = new URL("../src/providers/fixtures/github.json", import.meta.url);
await writeFile(out, `${JSON.stringify(exchanges, null, 2)}\n`);
console.info(`Recorded ${exchanges.length} exchanges to ${out.pathname}`);

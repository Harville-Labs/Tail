/**
 * Records the GitLab REST exchanges the provider tests replay. Run it against a throwaway
 * project you own; it creates two issues there, closes them, and comments on one.
 *
 *   glab config get token --host gitlab.com | bun packages/server/scripts/record-gitlab.ts group/project
 */
import { writeFile } from "node:fs/promises";
import { createGitLabProvider } from "../src/providers/gitlab.ts";
import { expectRefusal, recordingFetch } from "./recorder.ts";

const repo = process.argv[2];
if (!repo?.includes("/")) throw new Error("Pass the project path, like group/project.");
const owner = repo.split("/")[0] ?? "";
const token = (await new Response(Bun.stdin.stream()).text()).trim();
if (!token)
  throw new Error(
    "Pipe a GitLab token on stdin, for example `glab config get token --host gitlab.com |`.",
  );

const KEPT_HEADERS = ["content-type", "x-next-page", "ratelimit-remaining", "ratelimit-reset"];

const scrub = (text: string) =>
  text
    .replaceAll(encodeURIComponent(repo), encodeURIComponent("acme/app"))
    .replaceAll(repo, "acme/app")
    .replaceAll(owner, "acme")
    .replace(/\/projects\/\d+/g, "/projects/1")
    .replace(/"(project_id|author_id)":\d+/g, '"$1":1');

function anonymize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(anonymize);
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value).map(([key, inner]) => [key, anonymize(inner)]);
  const object = Object.fromEntries(entries);
  if ("username" in object) Object.assign(object, { id: 1, name: "Acme", avatar_url: null });
  return object;
}

const { fetch: recording, exchanges } = recordingFetch({
  keptHeaders: KEPT_HEADERS,
  scrub,
  anonymize,
});

const gitlab = createGitLabProvider({ fetch: recording });
const connection = { baseUrl: "https://gitlab.com", repo, token };
const created = await gitlab.createIssue({
  connection,
  tailId: crypto.randomUUID(),
  copies: [],
  fields: { title: "Recorded issue", body: "Steps to reproduce", state: "open", labels: ["bug"] },
});
await gitlab.updateIssue({
  connection,
  externalId: created.externalId,
  patch: { title: "Recorded issue, edited", state: "closed", labels: ["bug", "ui"] },
  copies: [],
});
await gitlab.getIssue({ connection, externalId: created.externalId });
const comment = await gitlab.createComment({
  connection,
  tailId: crypto.randomUUID(),
  issueExternalId: created.externalId,
  body: "Me too",
});
await gitlab.updateComment({
  connection,
  issueExternalId: created.externalId,
  externalId: comment.externalId,
  body: "Me too, edited",
});
await gitlab.listComments({ connection, issueExternalId: created.externalId });
await gitlab.createIssue({
  connection,
  tailId: crypto.randomUUID(),
  copies: [],
  fields: { title: "Recorded closed issue", body: "", state: "closed", labels: [] },
});
await gitlab.listIssuePage({ connection, since: null, page: 1, openOnly: false });
await gitlab.getIssue({ connection, externalId: "999999" });
await gitlab
  .getIssue({ connection: { ...connection, token: "glpat-revoked" }, externalId: "1" })
  .catch(expectRefusal);

const out = new URL("../src/providers/fixtures/gitlab.json", import.meta.url);
await writeFile(out, `${JSON.stringify(exchanges, null, 2)}\n`);
console.info(`Recorded ${exchanges.length} exchanges to ${out.pathname}`);

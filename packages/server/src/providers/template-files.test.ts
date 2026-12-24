import { describe, expect, test } from "bun:test";
import { createGitHubProvider } from "./github.ts";
import { createGitLabProvider } from "./gitlab.ts";
import { stubGitHubApp } from "./replay.ts";
import { ProviderError } from "./types.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const base64 = (text: string) => Buffer.from(text).toString("base64");

function serve(routes: Record<string, () => Response>) {
  const seen: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const key = `${url.pathname}${url.search}`;
    seen.push(key);
    const route = routes[key] ?? routes[url.pathname];
    return route ? route() : json({ message: "Not Found" }, 404);
  }) as typeof fetch;
  return { fetcher, seen };
}

describe("GitHub issue template files", () => {
  const connection = {
    baseUrl: "https://api.github.com",
    repo: "acme/app",
    auth: { kind: "installation" as const, installationId: 7 },
  };
  const folder = "/repos/acme/app/contents/.github%2FISSUE_TEMPLATE";
  const entry = (name: string, size = 10) => ({
    type: "file",
    name,
    path: `.github/ISSUE_TEMPLATE/${name}`,
    size,
  });

  test("reads Markdown templates and forms from the folder, skipping config.yml", async () => {
    const { fetcher, seen } = serve({
      [folder]: () =>
        json([entry("bug.md"), entry("config.yml"), entry("form.yml"), entry("notes.txt")]),
      [`${folder}%2Fbug.md`]: () => json({ content: base64("# Bug"), encoding: "base64" }),
      [`${folder}%2Fform.yml`]: () => json({ content: base64("name: F"), encoding: "base64" }),
    });
    const github = createGitHubProvider({ fetch: fetcher, app: stubGitHubApp() });
    expect(await github.listIssueTemplateFiles({ connection })).toEqual([
      { path: ".github/ISSUE_TEMPLATE/bug.md", text: "# Bug" },
      { path: ".github/ISSUE_TEMPLATE/form.yml", text: "name: F" },
    ]);
    expect(seen).not.toContain(`${folder}%2Fconfig.yml`);
  });

  test("a repository without the folder has no templates", async () => {
    const github = createGitHubProvider({ fetch: serve({}).fetcher, app: stubGitHubApp() });
    expect(await github.listIssueTemplateFiles({ connection })).toEqual([]);
  });

  test("a missing Contents permission says which permission to accept", async () => {
    const { fetcher } = serve({
      [folder]: () => json({ message: "Resource not accessible by integration" }, 403),
    });
    const github = createGitHubProvider({ fetch: fetcher, app: stubGitHubApp() });
    const error = await github.listIssueTemplateFiles({ connection }).catch((e) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind: "forbidden" });
    expect(error.message).toContain("Contents read permission");
  });
});

describe("GitLab issue template files", () => {
  const connection = {
    baseUrl: "https://gitlab.example",
    repo: "acme/app",
    auth: { kind: "token" as const, token: "glpat-test" },
  };
  const project = "/api/v4/projects/acme%2Fapp";

  test("reads the Markdown files in .gitlab/issue_templates from the default branch", async () => {
    const { fetcher, seen } = serve({
      [`${project}/repository/tree`]: () =>
        json([
          { type: "blob", name: "Bug.md", path: ".gitlab/issue_templates/Bug.md" },
          { type: "tree", name: "old", path: ".gitlab/issue_templates/old" },
        ]),
      [`${project}/repository/files/.gitlab%2Fissue_templates%2FBug.md`]: () =>
        json({ content: base64("## Summary"), encoding: "base64", size: 10 }),
    });
    const gitlab = createGitLabProvider({ fetch: fetcher });
    expect(await gitlab.listIssueTemplateFiles({ connection })).toEqual([{
      path: ".gitlab/issue_templates/Bug.md",
      text: "## Summary",
    }]);
    expect(seen).toContain(
      `${project}/repository/files/.gitlab%2Fissue_templates%2FBug.md?ref=HEAD`,
    );
  });

  test("a project without the folder has no templates", async () => {
    const gitlab = createGitLabProvider({ fetch: serve({}).fetcher });
    expect(await gitlab.listIssueTemplateFiles({ connection })).toEqual([]);
  });
});

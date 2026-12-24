import { describe, expect, test } from "bun:test";
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from "../testing.ts";
import { ForbiddenError } from "./errors.ts";

const project = "/api/v4/projects/acme%2Fapp";
const START = { "Bug.md": "## Steps\n", "Idea.md": "## Problem\n" };
let files: Record<string, string> = { ...START };
let refuse = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** GitLab's tree and files endpoints for one project's `.gitlab/issue_templates`. */
const gitlab = (async (input: string | URL | Request) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (refuse) return json({ message: "403 Forbidden" }, 403);
  if (url.pathname === `${project}/repository/tree`) {
    return json(
      Object.keys(files).map((name) => ({
        type: "blob",
        name,
        path: `.gitlab/issue_templates/${name}`,
      })),
    );
  }
  const file = url.pathname.match(/\/repository\/files\/\.gitlab%2Fissue_templates%2F(.+)$/);
  const text = file?.[1] ? files[decodeURIComponent(file[1])] : undefined;
  if (text === undefined) return json({ message: "404 File Not Found" }, 404);
  return json({ content: Buffer.from(text).toString("base64"), encoding: "base64", size: 20 });
}) as typeof fetch;

async function setup({ db, services }: TestDb) {
  refuse = false;
  files = { ...START };
  const owner = await createUser(db, { name: "Owner" });
  const member = await createUser(db, { name: "Member" });
  const tail = await services.projects.create(owner, { key: "TAIL", name: "Tail" });
  await services.memberships.add(owner, tail.id, { email: member.email, role: "member" });
  const { integration } = await services.integrations.create(owner, tail.id, {
    provider: "gitlab",
    baseUrl: "https://gitlab.example",
    repo: "acme/app",
    token: "glpat-test",
  });
  return { owner, member, tail, integration };
}

describe.skipIf(!testDatabaseUrl)("importing issue templates", () => {
  const t = useTestDatabase({ fetch: gitlab });

  test("lists each repository with its templates and the labels the project lacks", async () => {
    const env = t();
    const { owner, member, tail } = await setup(env);
    await env.services.labels.create(owner, tail.id, { name: "Feature" });
    await env.services.templates.create(owner, tail.id, { name: "idea" });
    await expect(env.services.templateImport.sources(member, tail.id)).rejects.toThrow(
      ForbiddenError,
    );
    const [source] = await env.services.templateImport.sources(owner, tail.id);
    expect(source).toMatchObject({ provider: "gitlab", repo: "acme/app", error: null });
    expect(source?.templates.map((x) => [x.name, x.exists])).toEqual([
      ["Bug", false],
      ["Idea", true],
    ]);
  });

  test("labels map to project labels by name, ignoring case, and missing ones are created only when asked", async () => {
    const env = t();
    const { owner, tail, integration } = await setup(env);
    const existing = await env.services.labels.create(owner, tail.id, { name: "Bug" });
    const withLabels = (labels: string) =>
      `---\nname: Crash\nlabels: ${labels}\n---\nWhat crashed?\n`;
    files["Crash.md"] = withLabels("bug, needs-triage");

    const dropped = await env.services.templateImport.import(owner, tail.id, {
      integrationId: integration.id,
      paths: [".gitlab/issue_templates/Crash.md"],
    });
    expect(dropped.imported.map((x) => [x.name, x.labelIds, x.body])).toEqual([[
      "Crash",
      [existing.id],
      "What crashed?\n",
    ]]);
    expect(dropped.droppedLabels).toEqual(["needs-triage"]);
    expect((await env.services.labels.list(owner, tail.id)).map((l) => l.name)).toEqual(["Bug"]);

    files["Crash.md"] = withLabels("BUG, needs-triage").replace("Crash", "Crash again");
    const created = await env.services.templateImport.import(owner, tail.id, {
      integrationId: integration.id,
      paths: [".gitlab/issue_templates/Crash.md"],
      createMissingLabels: true,
    });
    const labels = await env.services.labels.list(owner, tail.id);
    expect(labels.map((l) => l.name)).toEqual(["Bug", "needs-triage"]);
    expect(created.createdLabels).toEqual(["needs-triage"]);
    expect(created.imported[0]?.labelIds.toSorted()).toEqual(labels.map((l) => l.id).toSorted());
  });

  test("a template whose name exists, or a file that is gone, is skipped with a reason", async () => {
    const env = t();
    const { owner, tail, integration } = await setup(env);
    await env.services.templates.create(owner, tail.id, { name: "Bug" });
    const result = await env.services.templateImport.import(owner, tail.id, {
      integrationId: integration.id,
      paths: [
        ".gitlab/issue_templates/Bug.md",
        ".gitlab/issue_templates/Idea.md",
        ".gitlab/issue_templates/Gone.md",
      ],
    });
    expect(result.imported.map((x) => x.name)).toEqual(["Idea"]);
    expect(result.skipped).toEqual([
      { path: ".gitlab/issue_templates/Bug.md", reason: 'A template named "Bug" exists.' },
      {
        path: ".gitlab/issue_templates/Gone.md",
        reason: "The repository no longer has this file.",
      },
    ]);
  });

  test("a repository Tail may not read reports why instead of failing the listing", async () => {
    const env = t();
    const { owner, tail } = await setup(env);
    refuse = true;
    const [source] = await env.services.templateImport.sources(owner, tail.id);
    expect(source?.templates).toEqual([]);
    expect(source?.error).toContain("read_repository");
  });
});

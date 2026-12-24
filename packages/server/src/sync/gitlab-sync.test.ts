import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { externalLinks, milestoneLinks } from "../db/schema/index.ts";
import recorded from "../providers/fixtures/gitlab.json";
import { createGitLabProvider } from "../providers/gitlab.ts";
import { providerRegistry } from "../providers/registry.ts";
import { type Exchange, replayFetch } from "../providers/replay.ts";
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from "../testing.ts";
import { createSync } from "./index.ts";

const exchanges = recorded as Exchange[];
const project = "/api/v4/projects/acme%2Fapp";
const find = (method: string, path: string) => {
  const found = exchanges.find((e) => e.method === method && e.path.split("?")[0] === path);
  if (!found) throw new Error(`No recorded ${method} ${path}`);
  return found;
};
const recordedIssue = find("POST", `${project}/issues`).body as Record<string, unknown> & {
  iid: number;
};
const n = String(recordedIssue.iid);
const issuePath = `${project}/issues/${n}`;
const notesPath = `${issuePath}/notes`;
const recordedNotes = find("GET", notesPath).body as ({ system: boolean } & object)[];
const systemNote = recordedNotes.find((note) => note.system);
const userNote = recordedNotes.find((note) => !note.system) as Record<string, unknown>;

type IssueFields = { title?: string; description?: string; state?: string; labels?: string[] };

const reply = (method: string, path: string, body: unknown, status = 200): Exchange => ({
  method,
  path,
  requestBody: null,
  status,
  headers: { "content-type": "application/json" },
  body,
});
/** The issue as GitLab answers it, then its links, which Tail reads for blocking links. */
const issue = (fields: IssueFields, updatedAt = "2026-11-29T10:00:00.000Z") => [
  reply("GET", issuePath, { ...recordedIssue, ...fields, updated_at: updatedAt }),
  reply("GET", `${issuePath}/links`, []),
];
const notes = (...list: unknown[]) =>
  reply("GET", `${notesPath}?order_by=created_at&sort=asc&per_page=100&page=1`, list);
const note = (id: number, body: string) => ({ ...userNote, id, body });
const label = (id: number, name: string, color: string) => ({
  id,
  name,
  color,
  description: null,
  is_project_label: true,
});
const projectLabels = (...list: unknown[]) =>
  reply("GET", `${project}/labels?per_page=100&page=1`, list);

const opened: IssueFields = {
  title: "Crash on save",
  description: "Steps",
  state: "opened",
  labels: ["bug"],
};

async function setup(env: TestDb, script: Exchange[]) {
  const owner = await createUser(env.db, { name: "Owner" });
  const tail = await env.services.projects.create(owner, { key: "TAIL", name: "Tail" });
  const { integration } = await env.services.integrations.create(owner, tail.id, {
    provider: "gitlab",
    repo: "acme/app",
    token: "glpat-test",
  });
  const replay = replayFetch(script);
  const providers = providerRegistry({ gitlab: createGitLabProvider({ fetch: replay.fetch }) });
  const sync = createSync({ ...env, providers });
  await env.jobs.boss.deleteAllJobs();
  const pull = () => sync.pullIssue({ integrationId: integration.id, externalId: n });
  const linked = async () => {
    const [link] = await env.db.select().from(externalLinks).where(eq(externalLinks.externalId, n));
    if (!link?.issueId) throw new Error(`No link for ${n}`);
    return { link, issue: await env.services.issues.get(owner, link.issueId) };
  };
  return { owner, integration, sync, replay, pull, linked };
}

const writes = <T extends { method: string }>(sent: T[]) => sent.filter((r) => r.method !== "GET");

describe.skipIf(!testDatabaseUrl)("sync with the GitLab provider", () => {
  const t = useTestDatabase();

  test("a GitLab issue is imported with its comments and without system notes", async () => {
    const env = t();
    const s = await setup(env, [...issue(opened), notes(systemNote, note(11, "Me too"))]);
    await s.pull();

    const { link, issue: imported } = await s.linked();
    expect(imported).toMatchObject({
      title: "Crash on save",
      body: "Steps",
      status: { name: "Triage" },
    });
    expect(imported.source).toBe("gitlab");
    expect(imported.labels.map((l) => l.name)).toEqual(["bug"]);
    expect(link.externalUrl).toBe(String(recordedIssue.web_url));
    const comments = await env.services.comments.list(s.owner, imported.id);
    expect(comments.map((c) => [c.body, c.externalAuthor])).toEqual([["Me too", "acme"]]);
    expect(writes(s.replay.sent)).toEqual([]);
    expect(s.replay.remaining()).toBe(0);
  });

  test("an edit on GitLab updates the linked issue and writes nothing back", async () => {
    const env = t();
    const edited = { title: "New", state: "closed", labels: ["ui"] };
    const s = await setup(env, [
      ...issue(opened),
      notes(),
      ...issue({ ...opened, ...edited }, "2026-11-29T11:00:00.000Z"),
      projectLabels(label(1, "bug", "#d9534f"), label(2, "ui", "#5cb85c")),
      notes(),
    ]);
    await s.pull();
    await s.pull();

    const { issue: after } = await s.linked();
    expect(after).toMatchObject({ title: "New", status: { name: "Done" } });
    expect(after.labels).toMatchObject([{ name: "ui", color: "#5cb85c" }]);
    expect(writes(s.replay.sent)).toEqual([]);
    expect(s.replay.remaining()).toBe(0);
  });

  test("an edit in Tail is pushed, and the echo of that push changes nothing", async () => {
    const env = t();
    const pushed = { ...opened, title: "Edited in Tail", state: "closed" };
    const s = await setup(env, [
      ...issue(opened),
      notes(),
      ...issue(opened),
      reply("PUT", issuePath, { ...recordedIssue, ...pushed, updated_at: "2026-11-29T12:00:00Z" }),
      notes(),
      ...issue(pushed, "2026-11-29T12:00:00Z"),
      ...issue(pushed, "2026-11-29T12:00:00Z"),
      notes(),
    ]);
    await s.pull();
    const { issue: before } = await s.linked();
    const edited = await env.services.issues.update(s.owner, before.id, {
      version: before.version,
      title: "Edited in Tail",
      status: "Canceled",
    });
    await s.sync.pushIssue({ issueId: before.id });

    expect(writes(s.replay.sent).map((r) => [r.method, r.body])).toEqual([[
      "PUT",
      { title: "Edited in Tail", state_event: "close" },
    ]]);

    await s.pull();
    const { issue: after } = await s.linked();
    expect(after.version).toBe(edited.version);
    expect(after.status.name).toBe("Canceled");
    expect(writes(s.replay.sent)).toHaveLength(1);
    expect(s.replay.remaining()).toBe(0);
  });

  test("a Tail comment is posted once and not copied back", async () => {
    const env = t();
    const posted = note(21, "From Tail");
    const s = await setup(env, [
      ...issue(opened),
      notes(),
      ...issue(opened),
      notes(),
      reply("POST", notesPath, posted, 201),
      ...issue(opened),
      notes(systemNote, posted),
    ]);
    await s.pull();
    const { issue: imported } = await s.linked();
    const local = await env.services.comments.create(s.owner, imported.id, { body: "From Tail" });
    await s.sync.pushIssue({ issueId: imported.id });
    await s.pull();

    expect(writes(s.replay.sent).map((r) => [r.method, r.path, r.body])).toEqual([[
      "POST",
      notesPath,
      { body: `From Tail\n\n<!-- tail:${local.id} -->` },
    ]]);
    const comments = await env.services.comments.list(s.owner, imported.id);
    expect(comments.map((c) => c.body)).toEqual(["From Tail"]);
    expect(s.replay.remaining()).toBe(0);
  });

  test("a webhook is queued only with the integration’s token", async () => {
    const env = t();
    const s = await setup(env, []);
    const { integration } = s;
    const secret = (await env.services.integrations.webhookSecret(s.owner, integration.id)) ?? "";
    const request = (token: string) => ({
      headers: new Headers({ "x-gitlab-event": "Note Hook", "x-gitlab-token": token }),
      rawBody: JSON.stringify({
        object_attributes: { id: 5, noteable_type: "Issue", system: false },
        issue: { iid: Number(n) },
      }),
    });
    const base = { provider: "gitlab" as const, integrationId: integration.id };
    expect(await s.sync.receiveWebhook({ ...base, request: request("wrong") })).toBe(
      "unauthorized",
    );
    expect(await s.sync.receiveWebhook({ ...base, request: request(secret) })).toBe("queued");
    const pulls = (await env.jobs.boss.findJobs("sync.pull-issue")).map((j) => j.data);
    expect(pulls).toEqual([{ integrationId: integration.id, externalId: n }]);
  });

  test("a GitLab milestone event deletes in Tail a milestone deleted on GitLab", async () => {
    const env = t();
    const s = await setup(env, [reply("GET", `${project}/milestones?per_page=100&page=1`, [])]);
    const milestone = await env.services.milestones.create(s.owner, s.integration.projectId, {
      title: "v1",
    });
    await env.db.insert(milestoneLinks).values({
      integrationId: s.integration.id,
      milestoneId: milestone.id,
      externalId: "41",
      externalUrl: "https://gitlab.com/acme/app/-/milestones/3",
      baseSnapshot: { title: "v1", description: "", dueDate: null, state: "open" },
      externalUpdatedAt: new Date("2026-11-29T10:00:00Z"),
    });
    const secret = (await env.services.integrations.webhookSecret(s.owner, s.integration.id)) ?? "";
    const queued = await s.sync.receiveWebhook({
      provider: "gitlab",
      integrationId: s.integration.id,
      request: {
        headers: new Headers({ "x-gitlab-event": "Milestone Hook", "x-gitlab-token": secret }),
        rawBody: JSON.stringify({
          object_kind: "milestone",
          action: "delete",
          object_attributes: { id: 41, iid: 3, title: "v1" },
        }),
      },
    });
    expect(queued).toBe("queued");
    const [job] = await env.jobs.boss.findJobs("sync.milestones");
    await s.sync.milestones(job?.data as { integrationId: typeof s.integration.id });

    expect(await env.services.milestones.list(s.owner, s.integration.projectId)).toEqual([]);
    expect(await env.services.syncAudit.list(s.owner, s.integration.id)).toMatchObject([{
      kind: "milestone.deleted",
      subject: "v1",
    }]);
    expect(s.replay.remaining()).toBe(0);
  });
});

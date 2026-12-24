import { describe, expect, test } from "bun:test";
import type { IssueId } from "@tail/domain";
import { eq } from "drizzle-orm";
import { externalLinks, integrations, issues } from "../db/schema/index.ts";
import { providerRegistry } from "../providers/registry.ts";
import { ProviderError } from "../providers/types.ts";
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from "../testing.ts";
import { FAKE_AUTHOR, fakeProvider } from "./fake-provider.ts";
import { createSync } from "./index.ts";

async function setup(
  env: TestDb,
  options: { pushNewIssues?: boolean; importScope?: "open" | "all" } = {},
) {
  const owner = await createUser(env.db, { name: "Owner" });
  const project = await env.services.projects.create(owner, { key: "TAIL", name: "Tail" });
  const { integration, webhookSecret } = await env.services.integrations.create(owner, project.id, {
    provider: "gitlab",
    repo: "acme/app",
    token: "test-token",
    ...options,
  });
  const fake = fakeProvider();
  const sync = createSync({ ...env, providers: providerRegistry({ gitlab: fake.provider }) });
  await env.jobs.boss.deleteAllJobs();
  return { owner, project, integration, webhookSecret, fake, sync };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function issueFor(env: TestDb, s: Setup, externalId: string) {
  const [link] = await env.db
    .select()
    .from(externalLinks)
    .where(eq(externalLinks.externalId, externalId));
  if (!link?.issueId) throw new Error(`No link for ${externalId}`);
  return { link, issue: await env.services.issues.get(s.owner, link.issueId) };
}

async function linkCount(env: TestDb) {
  return (await env.db.select().from(externalLinks)).length;
}

async function jobsNamed(env: TestDb, name: "notify.issue" | "sync.push-issue") {
  return (await env.jobs.boss.findJobs(name)).map((job) => job.data);
}

const later = (ms: number) => new Date(Date.now() + ms);

describe.skipIf(!testDatabaseUrl)("sync", () => {
  const t = useTestDatabase();

  test("an issue opened on the provider is imported with its labels and comments", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fake.open({ title: "Crash on save", body: "Steps", labels: ["bug"] });
    s.fake.comment(remote.externalId, "Me too", "octocat");

    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });

    const { link, issue } = await issueFor(env, s, remote.externalId);
    expect(issue).toMatchObject({
      title: "Crash on save",
      body: "Steps",
      status: { name: "Triage" },
    });
    expect(issue.source).toBe("gitlab");
    expect(issue.labels.map((l) => l.name)).toEqual(["bug"]);
    expect(link.baseSnapshot).toEqual({ ...remote.fields, type: "task" });
    const comments = await env.services.comments.list(s.owner, issue.id);
    expect(comments.map((c) => [c.body, c.externalAuthor])).toEqual([["Me too", "octocat"]]);
    expect(await jobsNamed(env, "notify.issue")).toEqual([{
      issueId: issue.id,
      event: "issue.synced",
    }]);
    expect(s.fake.writes).toEqual([]);
  });

  test("an imported issue keeps who opened it, and an older import gets it on the next pull", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fake.open({ title: "Crash on save" });
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    const { issue } = await issueFor(env, s, remote.externalId);
    expect(issue.externalAuthor).toEqual(FAKE_AUTHOR);

    await env.db
      .update(issues)
      .set({ externalAuthor: null, updatedAt: issue.updatedAt })
      .where(eq(issues.id, issue.id));
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    const pulled = await env.services.issues.get(s.owner, issue.id);
    expect(pulled.externalAuthor).toEqual(FAKE_AUTHOR);
    expect(pulled.updatedAt).toEqual(issue.updatedAt);
  });

  test("an edit on the provider updates the linked issue and writes nothing back", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fake.open({ title: "Old", labels: ["bug"] });
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });

    s.fake.edit(remote.externalId, { title: "New", state: "closed", labels: ["ui"] }, later(1000));
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });

    const { link, issue } = await issueFor(env, s, remote.externalId);
    expect(issue).toMatchObject({ title: "New", status: { name: "Done" } });
    expect(issue.labels.map((l) => l.name)).toEqual(["ui"]);
    expect(link.baseSnapshot).toMatchObject({ title: "New", state: "closed", labels: ["ui"] });
    expect(s.fake.writes).toEqual([]);
  });

  test("an edit in Tail is pushed, and the webhook for that push changes nothing", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fake.open({ title: "Old" });
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    const { issue } = await issueFor(env, s, remote.externalId);

    const edited = await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      title: "Edited in Tail",
      status: "Canceled",
    });
    expect(await jobsNamed(env, "sync.push-issue")).toEqual([{ issueId: issue.id }]);
    await s.sync.pushIssue({ issueId: issue.id });

    expect(s.fake.issues.get(remote.externalId)?.fields).toMatchObject({
      title: "Edited in Tail",
      state: "closed",
    });
    expect(s.fake.writes).toEqual([{ kind: "updateIssue", externalId: remote.externalId }]);

    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    const after = await issueFor(env, s, remote.externalId);
    expect(after.issue.version).toBe(edited.version);
    expect(after.issue.status.name).toBe("Canceled");
    expect(s.fake.writes).toHaveLength(1);
  });

  test("when both sides change, each takes the other side’s fields and the later edit wins a clash", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fake.open({ title: "Base", body: "base body" });
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    const { issue } = await issueFor(env, s, remote.externalId);

    await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      title: "Tail title",
      body: "Tail body",
    });
    s.fake.edit(
      remote.externalId,
      { title: "GitHub title", labels: ["from-github"] },
      later(60_000),
    );
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });

    const after = await issueFor(env, s, remote.externalId);
    expect(after.issue.title).toBe("GitHub title");
    expect(after.issue.body).toBe("Tail body");
    expect(after.issue.labels.map((l) => l.name)).toEqual(["from-github"]);
    expect(s.fake.issues.get(remote.externalId)?.fields).toEqual({
      title: "GitHub title",
      body: "Tail body",
      state: "open",
      closeReason: null,
      labels: ["from-github"],
      milestone: null,
      dueDate: null,
      estimate: null,
      assignees: [],
      type: null,
    });
    expect(after.link.baseSnapshot).toEqual({
      ...s.fake.issues.get(remote.externalId)?.fields,
      type: "task",
    });
    const events = await env.services.events.list(s.owner, issue.id);
    const conflicts = events.filter((e) => e.kind === "sync.conflict").map((e) => e.payload);
    expect(conflicts).toEqual([{
      field: "title",
      local: "Tail title",
      remote: "GitHub title",
      winner: "remote",
    }]);
  });

  test("replaying a pull or a push converges without duplicates", async () => {
    const env = t();
    const s = await setup(env, { pushNewIssues: true });
    const remote = s.fake.open({ title: "From GitHub" });
    s.fake.comment(remote.externalId, "First", "octocat");
    const pull = { integrationId: s.integration.id, externalId: remote.externalId };
    await s.sync.pullIssue(pull);
    await s.sync.pullIssue(pull);

    const local = await env.services.issues.create(s.owner, s.project.id, { title: "From Tail" });
    await env.services.comments.create(s.owner, local.id, { body: "Tail comment" });
    await s.sync.pushIssue({ issueId: local.id });
    await s.sync.pushIssue({ issueId: local.id });
    await s.sync.pullIssue(pull);

    const page = await env.services.issues.list(s.owner, s.project.id);
    expect(page.issues.map((i) => i.title).sort()).toEqual(["From GitHub", "From Tail"]);
    expect(s.fake.issues.size).toBe(2);
    expect(await linkCount(env)).toBe(4);
    expect(s.fake.writes.map((w) => w.kind)).toEqual(["createIssue", "createComment"]);
    const imported = await issueFor(env, s, remote.externalId);
    expect(await env.services.comments.list(s.owner, imported.issue.id)).toHaveLength(1);
    expect(await jobsNamed(env, "notify.issue")).toHaveLength(2);
  });

  test("an issue created in Tail is pushed only when the integration pushes new issues", async () => {
    const env = t();
    const s = await setup(env);
    const issue = await env.services.issues.create(s.owner, s.project.id, { title: "Local" });
    expect(await jobsNamed(env, "sync.push-issue")).toEqual([]);
    await s.sync.pushIssue({ issueId: issue.id as IssueId });
    expect(s.fake.writes).toEqual([]);
    expect(await linkCount(env)).toBe(0);
  });

  test("a webhook is queued only when its signature matches", async () => {
    const env = t();
    const s = await setup(env);
    const request = (signature: string) => ({
      headers: new Headers({ "x-signature": signature }),
      rawBody: JSON.stringify({ issue: "7", comment: "99" }),
    });
    const base = { provider: "gitlab" as const, integrationId: s.integration.id };
    expect(await s.sync.receiveWebhook({ ...base, request: request("wrong") })).toBe(
      "unauthorized",
    );
    expect(
      await s.sync.receiveWebhook({ ...base, provider: "github", request: request("x") }),
    ).toBe("not_found");
    expect(await s.sync.receiveWebhook({ ...base, request: request(s.webhookSecret) })).toBe(
      "queued",
    );
    const pulls = (await env.jobs.boss.findJobs("sync.pull-issue")).map((j) => j.data);
    expect(pulls).toEqual([{ integrationId: s.integration.id, externalId: "7" }]);
  });

  test("label and milestone webhooks queue a merge of the whole repository", async () => {
    const env = t();
    const s = await setup(env);
    const deliver = (event: string) =>
      s.sync.receiveWebhook({
        provider: "gitlab",
        integrationId: s.integration.id,
        request: {
          headers: new Headers({ "x-signature": s.webhookSecret }),
          rawBody: JSON.stringify({ event }),
        },
      });

    expect(await deliver("labels")).toBe("queued");
    expect(await deliver("milestones")).toBe("queued");

    const payload = { integrationId: s.integration.id };
    expect((await env.jobs.boss.findJobs("sync.labels")).map((j) => j.data)).toEqual([payload]);
    expect((await env.jobs.boss.findJobs("sync.milestones")).map((j) => j.data)).toEqual([payload]);
  });

  test("a poll imports what changed and records when it ran", async () => {
    const env = t();
    const s = await setup(env, { importScope: "all" });
    s.fake.open({ title: "One" });
    s.fake.open({ title: "Two", state: "closed" });
    await s.sync.poll({ integrationId: s.integration.id });
    await s.sync.poll({ integrationId: s.integration.id });

    const page = await env.services.issues.list(s.owner, s.project.id);
    expect(page.issues.map((i) => [i.title, i.status.name])).toEqual([
      ["Two", "Done"],
      ["One", "Triage"],
    ]);
    const view = await env.services.integrations.get(s.owner, s.integration.id);
    expect(view.lastPolledAt).not.toBeNull();
  });

  test("a refused token stops the integration and records why", async () => {
    const env = t();
    const s = await setup(env);
    s.fake.fail(new ProviderError("auth", "GitHub refused the token (HTTP 401)."));
    await s.sync.poll({ integrationId: s.integration.id });
    const view = await env.services.integrations.get(s.owner, s.integration.id);
    expect(view).toMatchObject({
      status: "error",
      lastError: "GitHub refused the token (HTTP 401).",
    });

    s.fake.fail(new ProviderError("unavailable", "GitHub returned HTTP 502."));
    await env.db
      .update(integrations)
      .set({ status: "active" })
      .where(eq(integrations.id, s.integration.id));
    await expect(s.sync.poll({ integrationId: s.integration.id })).rejects.toThrow("HTTP 502");
    expect((await env.services.integrations.get(s.owner, s.integration.id)).status).toBe("active");
  });
  test("a poll pushes a linked issue edited in Tail while sync was paused", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fake.open({ title: "Before" });
    await s.sync.poll({ integrationId: s.integration.id });
    const { issue } = await issueFor(env, s, remote.externalId);
    await env.services.integrations.update(s.owner, s.integration.id, { status: "paused" });
    await env.services.issues.update(s.owner, issue.id, { version: issue.version, title: "After" });
    await s.sync.pushIssue({ issueId: issue.id });
    expect(s.fake.writes).toEqual([]);

    await env.services.integrations.update(s.owner, s.integration.id, { status: "active" });
    await s.sync.poll({ integrationId: s.integration.id });
    expect(s.fake.issues.get(remote.externalId)?.fields.title).toBe("After");
  });
});

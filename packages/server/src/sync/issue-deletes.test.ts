import { describe, expect, test } from "bun:test";
import type { IntegrationId } from "@tail/domain";
import { and, eq } from "drizzle-orm";
import { externalLinks, integrations, issueEvents, issues } from "../db/schema/index.ts";
import { providerRegistry } from "../providers/registry.ts";
import { ProviderError } from "../providers/types.ts";
import {
  connectGitHubRepository,
  createUser,
  type TestDb,
  testDatabaseUrl,
  useTestDatabase,
} from "../testing.ts";
import { drainSyncJobs } from "./drain-jobs.ts";
import { type FakeProvider, fakeProvider, fakeRepositories } from "./fake-provider.ts";
import { createSync } from "./index.ts";

/** One Tail issue, "Crash on start", pushed to every repository with a comment on it. */
async function setup(env: TestDb, repos: readonly string[] = ["acme/a"]) {
  const owner = await createUser(env.db, { name: "Owner" });
  const project = await env.services.projects.create(owner, { key: "TAIL", name: "Tail" });
  const fakes: Record<string, FakeProvider> = {};
  const ids: Record<string, IntegrationId> = {};
  for (const repo of repos) {
    const connected = await connectGitHubRepository(env, project.id, repo, { pushNewIssues: true });
    ids[repo] = connected.integrationId;
    fakes[repo] = fakeProvider({ repo });
  }
  const sync = createSync({
    ...env,
    providers: providerRegistry({ github: fakeRepositories(fakes) }),
  });
  const drain = () => drainSyncJobs(env, sync);
  const fake = (repo = repos[0] as string) => fakes[repo] as FakeProvider;
  const id = (repo = repos[0] as string) => ids[repo] as IntegrationId;
  const issue = await env.services.issues.create(owner, project.id, { title: "Crash on start" });
  await env.services.comments.create(owner, issue.id, { body: "Seen on 1.2" });
  await drain();
  const remote = (repo?: string) => {
    const [only] = fake(repo).issues.values();
    if (!only) throw new Error(`No issue in ${repo ?? repos[0]}.`);
    return only;
  };
  for (const repo of repos) remote(repo);
  const exists = async () =>
    (await env.db.select().from(issues).where(eq(issues.id, issue.id))).length === 1;
  const links = (integrationId?: IntegrationId) =>
    env.db
      .select()
      .from(externalLinks)
      .where(integrationId ? eq(externalLinks.integrationId, integrationId) : undefined);
  const audit = (repo?: string) => env.services.syncAudit.list(owner, id(repo));
  const pull = (repo?: string, externalId = remote(repo).externalId) =>
    sync.pullIssue({ integrationId: id(repo), externalId });
  const status = async (repo?: string) => {
    const [row] = await env.db
      .select()
      .from(integrations)
      .where(eq(integrations.id, id(repo)));
    return row?.status;
  };
  return {
    owner,
    project,
    sync,
    drain,
    fake,
    id,
    issue,
    remote,
    exists,
    links,
    audit,
    pull,
    status,
  };
}

describe.skipIf(!testDatabaseUrl)("issue deletion from the provider", () => {
  const t = useTestDatabase();

  test("an issue deleted on the provider is deleted in Tail and audited", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.remote();
    s.fake().remove(remote.externalId);

    await s.pull("acme/a", remote.externalId);

    expect(await s.exists()).toBe(false);
    expect(await s.audit()).toMatchObject([{
      kind: "issue.deleted",
      subject: "TAIL-1 Crash on start",
      externalUrl: remote.url,
    }]);
    await s.drain();
    expect(s.fake().writes.filter((w) => w.kind === "deleteIssue")).toEqual([]);
  });

  test("a deletion on one repository deletes the copy in the other, but not twice in the first", async () => {
    const env = t();
    const s = await setup(env, ["acme/a", "acme/b"]);
    const remote = s.remote("acme/a");
    s.fake("acme/a").remove(remote.externalId);

    await s.pull("acme/a", remote.externalId);
    await s.drain();

    expect(await s.exists()).toBe(false);
    expect(s.fake("acme/b").issues.size).toBe(0);
    expect(s.fake("acme/b").writes.filter((w) => w.kind === "deleteIssue")).toHaveLength(1);
    expect(s.fake("acme/a").writes.filter((w) => w.kind === "deleteIssue")).toEqual([]);
  });

  test("the same deletion handled twice deletes once and records it once", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.remote();
    s.fake().remove(remote.externalId);

    await s.pull("acme/a", remote.externalId);
    await s.pull("acme/a", remote.externalId);

    expect(await s.exists()).toBe(false);
    expect(await s.audit()).toHaveLength(1);
  });

  test("auth failure does not delete", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.remote();
    s.fake().remove(remote.externalId);
    s.fake().failGone(new ProviderError("auth", "GitHub refused the Tail GitHub App."));

    await s.pull("acme/a", remote.externalId);

    expect(await s.exists()).toBe(true);
    expect(await s.links(s.id())).toHaveLength(2);
    expect(await s.status()).toBe("error");
    expect(await s.audit()).toEqual([]);
  });

  test("network error does not delete", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.remote();
    s.fake().remove(remote.externalId);
    s.fake().failGone(new ProviderError("unavailable", "GitHub returned HTTP 502."));

    await expect(s.pull("acme/a", remote.externalId)).rejects.toThrow("502");

    expect(await s.exists()).toBe(true);
    expect(await s.links(s.id())).toHaveLength(2);
    expect(await s.audit()).toEqual([]);
  });

  test("repository gone does not delete", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.remote();
    s.fake().deleteRepository();

    await s.pull("acme/a", remote.externalId);

    expect(await s.exists()).toBe(true);
    expect(await s.links(s.id())).toHaveLength(2);
    expect(await s.status()).toBe("error");
  });

  test("confidential/hidden issue is unlinked, not deleted", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.remote();
    s.fake().hide(remote.externalId);

    await s.pull("acme/a", remote.externalId);

    expect(await s.exists()).toBe(true);
    expect(await s.links(s.id())).toEqual([]);
    expect(await s.audit()).toEqual([]);
    const [event] = await env.db
      .select()
      .from(issueEvents)
      .where(and(eq(issueEvents.issueId, s.issue.id), eq(issueEvents.kind, "sync.unlinked")));
    expect(event?.payload).toMatchObject({ reason: "hidden", externalUrl: remote.url });
  });

  test("the daily recheck finds a deletion a lost webhook missed", async () => {
    const env = t();
    const s = await setup(env);
    s.fake().remove(s.remote().externalId);
    await env.db.update(externalLinks).set({ updatedAt: new Date(Date.now() - 2 * 86_400_000) });

    await s.sync.poll({ integrationId: s.id() });

    expect(await s.exists()).toBe(false);
  });
});

describe.skipIf(!testDatabaseUrl)("issue transfer on the provider", () => {
  const t = useTestDatabase();

  test("a transfer to a repository the project syncs moves the link and its comment links", async () => {
    const env = t();
    const s = await setup(env, ["acme/a"]);
    const b = await connectGitHubRepository(env, s.project.id, "acme/B");
    const fakeB = fakeProvider({ repo: "acme/B" });
    const sync = createSync({
      ...env,
      providers: providerRegistry({
        github: fakeRepositories({ "acme/a": s.fake("acme/a"), "acme/B": fakeB }),
      }),
    });
    const old = s.remote();
    const moved = fakeB.open({ title: "Crash on start", body: old.fields.body });
    for (const c of s.fake().comments.get(old.externalId) ?? []) {
      fakeB.comments.set(moved.externalId, [{ ...c, issueExternalId: moved.externalId }]);
    }
    s.fake().transfer(old.externalId, { repo: "acme/b", externalId: moved.externalId });

    await sync.pullIssue({ integrationId: s.id(), externalId: old.externalId });
    await drainSyncJobs(env, sync);

    expect(await s.exists()).toBe(true);
    expect(await s.links(s.id())).toEqual([]);
    const linked = await s.links(b.integrationId);
    expect(linked.map((l) => [l.kind, l.externalId])).toEqual(expect.arrayContaining([
      ["issue", moved.externalId],
      ["comment", expect.any(String)],
    ]));
    expect(linked).toHaveLength(2);
    expect(fakeB.issues.size).toBe(1);
    expect(fakeB.comments.get(moved.externalId)).toHaveLength(1);
    expect((await env.services.comments.list(s.owner, s.issue.id)).length).toBe(1);
    const events = await env.db
      .select({ kind: issueEvents.kind, payload: issueEvents.payload })
      .from(issueEvents)
      .where(eq(issueEvents.issueId, s.issue.id));
    expect(events).toContainEqual({
      kind: "sync.transferred",
      payload: expect.objectContaining({ repo: "acme/B", externalNumber: moved.number }),
    });
    expect(s.fake().writes.filter((w) => w.kind === "createIssue")).toHaveLength(1);
  });

  test("a transfer elsewhere unlinks and keeps the issue, with an audit entry", async () => {
    const env = t();
    const s = await setup(env);
    const old = s.remote();
    s.fake().transfer(old.externalId, { repo: "someone/else", externalId: "9" });

    await s.pull("acme/a", old.externalId);
    await s.drain();

    expect(await s.exists()).toBe(true);
    expect(await s.links(s.id())).toEqual([]);
    expect(await s.audit()).toMatchObject([{
      kind: "issue.transferred",
      subject: "TAIL-1 Crash on start",
      externalUrl: old.url,
    }]);
    expect(s.fake().writes.filter((w) => w.kind === "createIssue")).toHaveLength(1);
  });
});

describe.skipIf(!testDatabaseUrl)("issue deletion from Tail", () => {
  const t = useTestDatabase();

  test("deleting an issue deletes its copy in every repository", async () => {
    const env = t();
    const s = await setup(env, ["acme/a", "acme/b"]);

    await env.services.issues.remove(s.owner, s.issue.id);
    const queued = await env.jobs.boss.findJobs("sync.delete-issue");
    await s.drain();

    expect(queued).toHaveLength(2);
    for (const repo of ["acme/a", "acme/b"]) expect(s.fake(repo).issues.size).toBe(0);
    for (const job of queued) {
      await s.sync.deleteIssue(job.data as Parameters<typeof s.sync.deleteIssue>[0]);
    }
    for (const repo of ["acme/a", "acme/b"]) {
      expect(s.fake(repo).writes.filter((w) => w.kind === "deleteIssue")).toHaveLength(1);
    }
  });

  test("the delete plan names each copy and what deleting the issue does to it", async () => {
    const env = t();
    const s = await setup(env, ["acme/a", "acme/b"]);
    await env.db
      .update(integrations)
      .set({ unsupportedFields: ["issue.delete"] })
      .where(eq(integrations.id, s.id("acme/b")));
    await env.db
      .update(integrations)
      .set({ status: "paused" })
      .where(eq(integrations.id, s.id("acme/a")));

    const plan = await env.services.externalLinks.deletePlan(s.owner, s.issue.id);
    const bulk = await env.services.bulk.deletePlan(s.owner, s.project.id, { query: "" });

    expect(plan).toEqual({
      total: 2,
      copies: [
        {
          issueKey: "TAIL-1",
          provider: "github",
          repo: "acme/a",
          externalNumber: s.remote("acme/a").number,
          externalUrl: s.remote("acme/a").url,
          outcome: "delete",
          waits: true,
        },
        {
          issueKey: "TAIL-1",
          provider: "github",
          repo: "acme/b",
          externalNumber: s.remote("acme/b").number,
          externalUrl: s.remote("acme/b").url,
          outcome: "close",
          waits: false,
        },
      ],
    });
    expect(bulk).toEqual(plan);
  });

  test("bulk delete deletes the copies too", async () => {
    const env = t();
    const s = await setup(env);

    await env.services.bulk.remove(s.owner, s.project.id, { ids: [s.issue.id] });
    await s.drain();

    expect(s.fake().issues.size).toBe(0);
  });

  test("a refused delete closes the copy as not planned with one comment, and stops trying", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.remote();
    s.fake().refuseDeletes();

    await env.services.issues.remove(s.owner, s.issue.id);
    const [job] = await env.jobs.boss.findJobs("sync.delete-issue");
    await s.drain();
    await s.sync.deleteIssue(job?.data as Parameters<typeof s.sync.deleteIssue>[0]);

    const copy = s.fake().issues.get(remote.externalId);
    expect(copy?.fields).toMatchObject({ state: "closed", closeReason: "not_planned" });
    expect(
      s
        .fake()
        .comments.get(remote.externalId)
        ?.map((c) => c.body),
    ).toEqual([
      "Seen on 1.2",
      "This issue was deleted in Tail. GitHub did not let Tail delete it, so Tail closed it instead.",
    ]);
    const [row] = await env.db.select().from(integrations).where(eq(integrations.id, s.id()));
    expect(row?.unsupportedFields).toContain("issue.delete");
    expect(await s.audit()).toMatchObject([{
      kind: "issue.delete_refused",
      subject: "TAIL-1 Crash on start",
      externalUrl: remote.url,
    }]);
  });
});

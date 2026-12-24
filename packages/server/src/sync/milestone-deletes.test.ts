import { describe, expect, test } from "bun:test";
import type { IntegrationId } from "@tail/domain";
import { and, eq } from "drizzle-orm";
import { externalLinks, issueEvents, milestoneLinks } from "../db/schema/index.ts";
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

/** Each repository has a v1.0 milestone and an issue in it, imported into one Tail milestone. */
async function setup(env: TestDb, repos: readonly string[] = ["acme/a"]) {
  const owner = await createUser(env.db, { name: "Owner" });
  const project = await env.services.projects.create(owner, { key: "TAIL", name: "Tail" });
  const fakes: Record<string, FakeProvider> = {};
  const ids: Record<string, IntegrationId> = {};
  for (const repo of repos) {
    ids[repo] = (await connectGitHubRepository(env, project.id, repo)).integrationId;
    fakes[repo] = fakeProvider({ repo });
  }
  const sync = createSync({
    ...env,
    providers: providerRegistry({ github: fakeRepositories(fakes) }),
  });
  const fake = (repo = repos[0] as string) => fakes[repo] as FakeProvider;
  const id = (repo = repos[0] as string) => ids[repo] as IntegrationId;
  const issueIds = [];
  for (const repo of repos) {
    fake(repo).milestone({ title: "v1.0" });
    const remote = fake(repo).open({ title: `Crash in ${repo}`, milestone: "v1.0" });
    await sync.pullIssue({ integrationId: id(repo), externalId: remote.externalId });
    const [link] = await env.db
      .select()
      .from(externalLinks)
      .where(and(eq(externalLinks.integrationId, id(repo)), eq(externalLinks.kind, "issue")));
    if (!link?.issueId) throw new Error(`No issue imported from ${repo}.`);
    issueIds.push(link.issueId);
  }
  await env.jobs.boss.deleteAllJobs();
  const [milestone, ...others] = await env.services.milestones.list(owner, project.id);
  if (!milestone || others.length > 0) throw new Error("Expected one Tail milestone.");
  return {
    owner,
    project,
    sync,
    fake,
    id,
    issueIds,
    milestone,
    drain: () => drainSyncJobs(env, sync),
    milestoneEvent: (repo?: string) => sync.milestones({ integrationId: id(repo) }),
    remoteMilestone: (repo?: string) => [...fake(repo).milestones.values()][0],
    tailMilestones: () => env.services.milestones.list(owner, project.id),
  };
}

describe.skipIf(!testDatabaseUrl)("milestone deletion", () => {
  const t = useTestDatabase();

  test("a milestone deleted on the provider is deleted in Tail and taken off its issues", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.remoteMilestone();
    s.fake().removeMilestone(remote?.externalId ?? "");

    await s.milestoneEvent();

    expect(await s.tailMilestones()).toEqual([]);
    const [issueId] = s.issueIds;
    if (!issueId) throw new Error("No issue.");
    expect((await env.services.issues.get(s.owner, issueId)).milestone).toBeNull();
    const [event] = await env.db
      .select()
      .from(issueEvents)
      .where(and(eq(issueEvents.issueId, issueId), eq(issueEvents.kind, "issue.updated")));
    expect(event?.payload).toEqual({
      changes: { milestone: { from: { id: s.milestone.id, title: "v1.0" }, to: null } },
    });
    expect(await env.services.syncAudit.list(s.owner, s.id())).toMatchObject([{
      kind: "milestone.deleted",
      subject: "v1.0",
      externalUrl: remote?.url,
    }]);

    await s.drain();
    expect(s.fake().writes).toEqual([]);
  });

  test("the same provider deletion handled twice deletes once and records it once", async () => {
    const env = t();
    const s = await setup(env);
    s.fake().removeMilestone(s.remoteMilestone()?.externalId ?? "");

    await s.milestoneEvent();
    await s.milestoneEvent();

    expect(await s.tailMilestones()).toEqual([]);
    expect(await env.services.syncAudit.list(s.owner, s.id())).toHaveLength(1);
  });

  test("a milestone deleted in Tail is deleted in every repository that has a copy", async () => {
    const env = t();
    const s = await setup(env, ["acme/a", "acme/b"]);
    expect(await env.db.select().from(milestoneLinks)).toHaveLength(2);

    await env.services.milestones.remove(s.owner, s.milestone.id);
    const queued = (await env.jobs.boss.findJobs("sync.delete-milestone")).map((job) => job.data);
    await s.drain();

    expect(s.remoteMilestone("acme/a")).toBeUndefined();
    expect(s.remoteMilestone("acme/b")).toBeUndefined();
    for (const payload of queued) {
      await s.sync.deleteMilestone(payload as Parameters<typeof s.sync.deleteMilestone>[0]);
    }
    for (const repo of ["acme/a", "acme/b"]) {
      expect(s.fake(repo).writes.filter((w) => w.kind === "deleteMilestone")).toHaveLength(1);
      expect([...s.fake(repo).issues.values()][0]?.fields.milestone).toBeNull();
    }
  });

  test("a deletion on one repository deletes the copy in the other, but not twice in the first", async () => {
    const env = t();
    const s = await setup(env, ["acme/a", "acme/b"]);
    s.fake("acme/a").removeMilestone(s.remoteMilestone("acme/a")?.externalId ?? "");

    await s.milestoneEvent("acme/a");
    await s.drain();

    expect(await s.tailMilestones()).toEqual([]);
    expect(s.remoteMilestone("acme/b")).toBeUndefined();
    expect(s.fake("acme/a").writes).toEqual([]);
  });

  test("a listing that fails deletes nothing", async () => {
    const env = t();
    const s = await setup(env);
    s.fake().removeMilestone(s.remoteMilestone()?.externalId ?? "");

    s.fake().fail(new ProviderError("unavailable", "GitHub returned HTTP 502."));
    await expect(s.milestoneEvent()).rejects.toThrow("502");
    s.fake().fail(new ProviderError("rate_limited", "GitHub rate limit reached."));
    await expect(s.milestoneEvent()).rejects.toThrow();
    s.fake().fail(new ProviderError("auth", "GitHub refused the Tail GitHub App."));
    await s.milestoneEvent();

    expect((await s.tailMilestones()).map((m) => m.title)).toEqual(["v1.0"]);
    expect(await env.db.select().from(milestoneLinks)).toHaveLength(1);
    expect(await env.services.syncAudit.list(s.owner, s.id())).toEqual([]);
  });
});

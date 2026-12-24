import { describe, expect, test } from "bun:test";
import { DEGRADED_POLL_CRON, POLL_CRON } from "@tail/domain";
import { eq } from "drizzle-orm";
import { externalLinks, integrations, issueEvents } from "../db/schema/index.ts";
import { RetryLater } from "../jobs/index.ts";
import { providerRegistry } from "../providers/registry.ts";
import { type ExternalIssue, type IssueProvider, ProviderError } from "../providers/types.ts";
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from "../testing.ts";
import { WorkerCrash } from "./chaos/chaos-provider.ts";
import { loadIntegration, syncEnv, withIntegrationLock } from "./context.ts";
import { fakeProvider } from "./fake-provider.ts";
import { createSync } from "./index.ts";
import { syncRemoteIssue } from "./issues.ts";

type Options = {
  pushNewIssues?: boolean;
  importScope?: "open" | "since" | "all";
  importSince?: Date;
};

async function setup(env: TestDb, options: Options = {}, wrap = (p: IssueProvider) => p) {
  const owner = await createUser(env.db, { name: "Owner" });
  const project = await env.services.projects.create(owner, { key: "TAIL", name: "Tail" });
  const { integration, webhookSecret } = await env.services.integrations.create(owner, project.id, {
    provider: "gitlab",
    repo: "acme/app",
    token: "test-token",
    ...options,
  });
  const fake = fakeProvider({ pageSize: 2 });
  const sync = createSync({
    ...env,
    providers: providerRegistry({ gitlab: wrap(fake.provider) }),
    origin: "https://tail.example",
  });
  await env.jobs.boss.deleteAllJobs();
  const id = integration.id;
  return {
    owner,
    project,
    integration,
    webhookSecret,
    fake,
    sync,
    poll: () => sync.poll({ integrationId: id }),
  };
}

const linksOf = (env: TestDb, kind: "issue" | "comment") =>
  env.db.select().from(externalLinks).where(eq(externalLinks.kind, kind));

const rowOf = async (env: TestDb, id: string) => {
  const [row] = await env.db
    .select()
    .from(integrations)
    .where(eq(integrations.id, id as never));
  if (!row) throw new Error("No integration row.");
  return row;
};

describe.skipIf(!testDatabaseUrl)("sync recovery", () => {
  const t = useTestDatabase();

  test("a crash after creating the provider issue links it on retry instead of creating it twice", async () => {
    const env = t();
    let crash = true;
    const s = await setup(env, { pushNewIssues: true }, (provider) => ({
      ...provider,
      async createIssue(input) {
        const created = await provider.createIssue(input);
        if (crash) {
          crash = false;
          throw new WorkerCrash("Crashed after createIssue.");
        }
        return created;
      },
    }));
    const issue = await env.services.issues.create(s.owner, s.project.id, {
      title: "Born in Tail",
    });
    await expect(s.sync.pushIssue({ issueId: issue.id })).rejects.toThrow(WorkerCrash);
    await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      title: "Renamed",
    });
    await s.sync.pushIssue({ issueId: issue.id });

    expect(s.fake.issues.size).toBe(1);
    expect([...s.fake.issues.values()][0]?.fields.title).toBe("Renamed");
    expect(await linksOf(env, "issue")).toHaveLength(1);
  });

  test("a crash after posting a comment links it on the next sync, on neither side twice", async () => {
    const env = t();
    let crash = true;
    const s = await setup(env, {}, (provider) => ({
      ...provider,
      async createComment(input) {
        const created = await provider.createComment(input);
        if (crash) {
          crash = false;
          throw new WorkerCrash("Crashed after createComment.");
        }
        return created;
      },
    }));
    const remote = s.fake.open({ title: "Remote" });
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    const [link] = await linksOf(env, "issue");
    if (!link?.issueId) throw new Error("Not imported.");
    await env.services.comments.create(s.owner, link.issueId, { body: "From Tail" });
    await expect(s.sync.pushIssue({ issueId: link.issueId })).rejects.toThrow(WorkerCrash);
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });

    expect(s.fake.comments.get(remote.externalId)?.map((c) => c.body)).toEqual(["From Tail"]);
    const local = await env.services.comments.list(s.owner, link.issueId);
    expect(local.map((c) => c.body)).toEqual(["From Tail"]);
    expect(await linksOf(env, "comment")).toHaveLength(1);
  });

  test("a rate limit queues the job for the retry time and says when sync continues", async () => {
    const env = t();
    const s = await setup(env);
    const retryAfter = new Date(Date.now() + 90_000);
    s.fake.fail(new ProviderError("rate_limited", "GitHub rate limit reached.", { retryAfter }));
    const error = await s.poll().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RetryLater);
    expect((error as RetryLater).at).toEqual(retryAfter);
    expect((await rowOf(env, s.integration.id)).lastError).toContain(retryAfter.toISOString());
  });

  test("the poll pushes a Tail issue and a comment whose pushes never ran", async () => {
    const env = t();
    const s = await setup(env, { pushNewIssues: true });
    const remote = s.fake.open({ title: "Remote" });
    await s.poll();
    const [link] = await linksOf(env, "issue");
    if (!link?.issueId) throw new Error("Not imported.");
    await env.services.issues.create(s.owner, s.project.id, {
      title: "Made while GitHub was down",
    });
    await env.services.comments.create(s.owner, link.issueId, { body: "Also while down" });
    await env.jobs.boss.deleteAllJobs();

    await s.poll();

    const titles = [...s.fake.issues.values()].map((issue) => issue.fields.title).sort();
    expect(titles).toEqual(["Made while GitHub was down", "Remote"]);
    expect(s.fake.comments.get(remote.externalId)?.map((c) => c.body)).toEqual(["Also while down"]);
  });

  test("an issue made private on the provider is unlinked with an event and not pushed again", async () => {
    const env = t();
    const s = await setup(env, { pushNewIssues: true });
    const remote = s.fake.open({ title: "Doomed" });
    await s.poll();
    s.fake.hide(remote.externalId);
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });

    expect(await linksOf(env, "issue")).toEqual([]);
    const events = await env.db
      .select()
      .from(issueEvents)
      .where(eq(issueEvents.kind, "sync.unlinked"));
    expect(events).toHaveLength(1);
    await s.poll();
    expect(s.fake.issues.size).toBe(0);
  });

  test("a deleted repository stops the integration and keeps every link", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fake.open({ title: "Kept" });
    await s.poll();
    s.fake.deleteRepository();
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    await s.poll();

    const row = await rowOf(env, s.integration.id);
    expect(row.status).toBe("error");
    expect(row.lastError).toContain("deleted");
    expect(await linksOf(env, "issue")).toHaveLength(1);
  });

  test("the import scope decides which unlinked issues come in", async () => {
    const env = t();
    const open = await setup(env);
    open.fake.open({ title: "Open" });
    open.fake.open({ title: "Closed", state: "closed" });
    await open.poll();
    const page = await env.services.issues.list(open.owner, open.project.id);
    expect(page.issues.map((i) => i.title)).toEqual(["Open"]);
  });

  test("a poll that fails mid-walk resumes from the last saved page", async () => {
    const env = t();
    const asked: (string | null)[] = [];
    let calls = 0;
    const s = await setup(env, { importScope: "all" }, (provider) => ({
      ...provider,
      async listIssuePage(input) {
        calls += 1;
        asked.push(input.since?.toISOString() ?? null);
        if (calls === 3) throw new ProviderError("unavailable", "GitHub returned HTTP 502.");
        return provider.listIssuePage(input);
      },
    }));
    const opened = [];
    for (let i = 1; i <= 6; i++) opened.push(s.fake.open({ title: `Issue ${i}` }));
    await expect(s.poll()).rejects.toThrow("502");
    expect(await linksOf(env, "issue")).toHaveLength(3);
    const saved = (await rowOf(env, s.integration.id)).pollCursor?.since;
    expect(saved).toBe(opened[2]?.updatedAt.toISOString());

    await s.poll();
    expect(await linksOf(env, "issue")).toHaveLength(6);
    expect(asked[3]).toBe(saved ?? "missing");
  });

  test("changes no webhook announced mark webhooks degraded and poll every minute until one arrives", async () => {
    const env = t();
    const s = await setup(env);
    await env.db
      .update(integrations)
      .set({ createdAt: new Date(Date.now() - 60 * 60_000) })
      .where(eq(integrations.id, s.integration.id));
    s.fake.open({ title: "Missed" }, new Date(Date.now() - 10 * 60_000));
    await s.poll();
    const degraded = await env.services.integrations.get(s.owner, s.integration.id);
    expect(degraded.webhook).toMatchObject({ state: "degraded", reason: "missed" });
    expect((await env.jobs.boss.getSchedule("sync.poll", s.integration.id))?.cron).toBe(
      DEGRADED_POLL_CRON,
    );

    await s.sync.receiveWebhook({
      provider: "gitlab",
      integrationId: s.integration.id,
      request: {
        headers: new Headers({ "x-signature": s.webhookSecret }),
        rawBody: '{"issue":"1"}',
      },
    });
    const healthy = await env.services.integrations.get(s.owner, s.integration.id);
    expect(healthy.webhook.state).toBe("healthy");
    expect((await env.jobs.boss.getSchedule("sync.poll", s.integration.id))?.cron).toBe(POLL_CRON);
  });

  test("a webhook the provider reports as disabled shows its detail", async () => {
    const env = t();
    const s = await setup(env);
    s.fake.setWebhookStatus({ state: "problem", detail: "GitLab disabled the webhook." });
    await s.poll();
    const view = await env.services.integrations.get(s.owner, s.integration.id);
    expect(view.webhook).toEqual({
      state: "degraded",
      reason: "reported",
      detail: "GitLab disabled the webhook.",
    });
  });

  test("a provider edit between the poll’s read and Tail’s write is merged again and recorded", async () => {
    const env = t();
    const s = await setup(env);
    const remote = s.fake.open({ title: "Base" });
    await s.poll();
    const [link] = await linksOf(env, "issue");
    if (!link?.issueId) throw new Error("Not imported.");
    const issue = await env.services.issues.get(s.owner, link.issueId);
    await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      title: "Tail title",
    });
    const listed = s.fake.issues.get(remote.externalId);
    if (!listed) throw new Error("No remote issue.");
    s.fake.edit(remote.externalId, { title: "GitHub title" }, new Date(Date.now() + 60_000));

    const deps = { ...env, providers: providerRegistry({ gitlab: s.fake.provider }) };
    const row = await loadIntegration(deps, s.integration.id);
    if (!row) throw new Error("No integration.");
    const syncing = syncEnv(deps, row);
    await withIntegrationLock(syncing, () => syncRemoteIssue(syncing, listed, { fresh: false }));

    const after = await env.services.issues.get(s.owner, issue.id);
    expect(after.title).toBe("GitHub title");
    expect(s.fake.issues.get(remote.externalId)?.fields.title).toBe("GitHub title");
    const conflicts = await env.db
      .select()
      .from(issueEvents)
      .where(eq(issueEvents.kind, "sync.conflict"));
    expect(conflicts.map((c) => c.payload)).toEqual([{
      field: "title",
      local: "Tail title",
      remote: "GitHub title",
      winner: "remote",
    }]);
  });

  test("a poll listing taken before a Tail edit was pushed leaves the edit alone", async () => {
    const env = t();
    let duringListing: (() => Promise<void>) | null = null;
    const s = await setup(env, {}, (provider) => ({
      ...provider,
      async listIssuePage(input) {
        const page = await provider.listIssuePage(input);
        const run = duringListing;
        duringListing = null;
        await run?.();
        return page;
      },
    }));
    const remote = s.fake.open({ title: "Crash in A" });
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    const [link] = await linksOf(env, "issue");
    if (!link?.issueId) throw new Error("Not imported.");
    const issueId = link.issueId;
    duringListing = async () => {
      const issue = await env.services.issues.get(s.owner, issueId);
      await env.services.issues.update(s.owner, issueId, {
        version: issue.version,
        title: "Crash in A, edited in Tail",
      });
      await s.sync.pushIssue({ issueId });
    };

    await s.poll();

    expect((await env.services.issues.get(s.owner, issueId)).title).toBe(
      "Crash in A, edited in Tail",
    );
    const updates = await env.db
      .select()
      .from(issueEvents)
      .where(eq(issueEvents.kind, "issue.updated"));
    expect(updates.map((event) => event.actor.kind)).toEqual(["user"]);
    expect(s.fake.writes).toEqual([{ kind: "updateIssue", externalId: remote.externalId }]);
  });

  test("a webhook read that lags behind Tail’s own push leaves the pushed edit alone", async () => {
    const env = t();
    let lagging: ExternalIssue | null = null;
    const s = await setup(env, {}, (provider) => ({
      ...provider,
      getIssue: async (input) => lagging ?? provider.getIssue(input),
    }));
    const remote = s.fake.open({ title: "Crash in A" });
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });
    const [link] = await linksOf(env, "issue");
    if (!link?.issueId) throw new Error("Not imported.");
    const issue = await env.services.issues.get(s.owner, link.issueId);
    await env.services.issues.update(s.owner, issue.id, {
      version: issue.version,
      title: "Crash in A, edited in Tail",
    });
    await s.sync.pushIssue({ issueId: issue.id });

    lagging = remote;
    await s.sync.pullIssue({ integrationId: s.integration.id, externalId: remote.externalId });

    expect((await env.services.issues.get(s.owner, issue.id)).title).toBe(
      "Crash in A, edited in Tail",
    );
    const updates = await env.db
      .select()
      .from(issueEvents)
      .where(eq(issueEvents.kind, "issue.updated"));
    expect(updates.map((event) => event.actor.kind)).toEqual(["user"]);
  });
});

import { describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { notifications } from "../db/schema/index.ts";
import type { JobPayload } from "../jobs/index.ts";
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from "../testing.ts";
import { ForbiddenError } from "./errors.ts";
import { INBOX_CHANNEL } from "./live.ts";

async function fanOutAll(env: TestDb): Promise<JobPayload<"issue-event.fan-out">[]> {
  const jobs = await env.jobs.boss.findJobs("issue-event.fan-out");
  const payloads = jobs.map((job) => job.data as JobPayload<"issue-event.fan-out">);
  for (const job of jobs) await env.jobs.boss.deleteJob("issue-event.fan-out", job.id);
  for (const payload of payloads) await env.services.inbox.fanOut(payload);
  return payloads;
}

async function team(env: TestDb) {
  const ada = await createUser(env.db, { name: "Ada" });
  const bea = await createUser(env.db, { name: "Bea" });
  const cy = await createUser(env.db, { name: "Cy" });
  const shop = await env.services.projects.create(ada, { key: "SHOP", name: "Shop" });
  for (const person of [bea, cy]) {
    await env.services.memberships.add(ada, shop.id, { email: person.email, role: "member" });
  }
  return { ada, bea, cy, shop };
}

describe.skipIf(!testDatabaseUrl)("inbox", () => {
  const t = useTestDatabase();

  test("assigning and mentioning someone gives them one entry per event, even when the job reruns", async () => {
    const env = t();
    const { ada, bea, cy, shop } = await team(env);
    const issue = await env.services.issues.create(ada, shop.id, { title: "Slow search" });
    await fanOutAll(env);
    await env.services.issues.update(ada, issue.id, {
      version: issue.version,
      assigneeId: bea.userId,
    });
    await env.services.comments.create(ada, issue.id, { body: "Over to you @Bea." });
    const events = await fanOutAll(env);
    for (const payload of events) await env.services.inbox.fanOut(payload);

    const page = await env.services.inbox.list(bea);
    expect(page.entries.map((e) => [e.reason, e.actor, e.summary])).toEqual([
      ["mentioned", "Ada", "commented"],
      ["assigned", "Ada", "assigned it to you"],
    ]);
    expect(page.entries[0]?.issue).toMatchObject({ key: "SHOP-1", title: "Slow search" });
    expect(await env.services.inbox.unreadCount(bea)).toBe(2);
    expect(await env.services.inbox.list(cy)).toEqual({ entries: [], nextCursor: null });
  });

  test("nobody gets an entry for their own change", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const issue = await env.services.issues.create(bea, shop.id, { title: "Mine" });
    await env.services.comments.create(bea, issue.id, { body: "Note to self, @Bea." });
    await env.services.issues.update(bea, issue.id, { version: issue.version, status: "done" });
    await fanOutAll(env);
    expect(await env.services.inbox.unreadCount(bea)).toBe(0);
    expect(await env.services.inbox.unreadCount(ada)).toBe(0);
  });

  test("a muted issue delivers mentions only; a watched one delivers everything", async () => {
    const env = t();
    const { ada, bea, cy, shop } = await team(env);
    const issue = await env.services.issues.create(bea, shop.id, { title: "Reported by Bea" });
    await fanOutAll(env);
    await env.services.alertSettings.setIssueWatch(bea, issue.id, false);
    await env.services.alertSettings.setIssueWatch(cy, issue.id, true);
    await env.services.comments.create(ada, issue.id, { body: "Looking." });
    await env.services.comments.create(ada, issue.id, { body: "@Bea can you confirm?" });
    await fanOutAll(env);

    const bea_ = await env.services.inbox.list(bea);
    expect(bea_.entries.map((e) => e.reason)).toEqual(["mentioned"]);
    const cy_ = await env.services.inbox.list(cy);
    expect(cy_.entries.map((e) => e.reason)).toEqual(["watching", "watching"]);
  });

  test("entries are written with email off, whatever the email level", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    await env.services.alertSettings.update(bea, {
      level: "off",
      delivery: "immediate",
      digestHour: 8,
      timeZone: "UTC",
    });
    const issue = await env.services.issues.create(ada, shop.id, {
      title: "For Bea",
      assigneeId: bea.userId,
    });
    expect(issue.assignee?.id).toBe(bea.userId);
    await fanOutAll(env);
    expect((await env.services.inbox.list(bea)).entries.map((e) => e.summary)).toEqual([
      "opened the issue",
    ]);
  });

  test("marking read by id, by issue, and all; unread filter and paging follow", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const one = await env.services.issues.create(ada, shop.id, { title: "One" });
    const two = await env.services.issues.create(ada, shop.id, { title: "Two" });
    for (const issue of [one, one, two, two]) {
      await env.services.comments.create(ada, issue.id, { body: "cc @Bea" });
    }
    await fanOutAll(env);

    const first = await env.services.inbox.list(bea, { limit: 3 });
    expect(first.entries).toHaveLength(3);
    const rest = await env.services.inbox.list(bea, { limit: 3, cursor: first.nextCursor ?? "" });
    expect(rest.entries).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();

    const [newest] = first.entries;
    expect(await env.services.inbox.markRead(bea, { ids: [newest?.id ?? ""] })).toBe(1);
    expect(await env.services.inbox.unreadCount(bea)).toBe(3);
    expect(await env.services.inbox.markRead(bea, { issueId: one.id })).toBe(2);
    const unread = await env.services.inbox.list(bea, { unread: true });
    expect(unread.entries.map((e) => e.issue.title)).toEqual(["Two"]);
    expect(await env.services.inbox.markRead(ada, { all: true })).toBe(0);
    expect(await env.services.inbox.markRead(bea, { all: true })).toBe(1);
    expect(await env.services.inbox.unreadCount(bea)).toBe(0);
  });

  test("marking read and archiving announce only the user id on the inbox channel", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const issue = await env.services.issues.create(ada, shop.id, { title: "One" });
    await env.services.comments.create(ada, issue.id, { body: "cc @Bea" });
    const client = postgres(testDatabaseUrl ?? "", { max: 1, onnotice: () => {} });
    const payloads: string[] = [];
    try {
      await client.listen(INBOX_CHANNEL, (payload) => payloads.push(payload));
      await fanOutAll(env);
      await env.services.inbox.markRead(bea, { issueId: issue.id });
      await env.services.inbox.archive(bea, issue.id);
      await Bun.sleep(100);
    } finally {
      await client.end({ timeout: 1 });
    }
    expect(payloads.map((p) => JSON.parse(p))).toEqual([
      { userId: bea.userId },
      { userId: bea.userId },
      { userId: bea.userId },
    ]);
  });

  test("archiving hides an issue until something new happens on it", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const issue = await env.services.issues.create(ada, shop.id, { title: "One" });
    await env.services.comments.create(ada, issue.id, { body: "cc @Bea" });
    await fanOutAll(env);
    expect(await env.services.inbox.archive(bea, issue.id)).toBe(1);
    expect((await env.services.inbox.list(bea)).entries).toEqual([]);
    expect(await env.services.inbox.unreadCount(bea)).toBe(0);

    await env.services.comments.create(ada, issue.id, { body: "Again, @Bea" });
    await fanOutAll(env);
    expect((await env.services.inbox.list(bea)).entries).toHaveLength(1);
  });

  test("read entries older than 90 days are deleted; unread and recent ones stay", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const issue = await env.services.issues.create(ada, shop.id, { title: "One" });
    for (const body of ["a @Bea", "b @Bea", "c @Bea"]) {
      await env.services.comments.create(ada, issue.id, { body });
    }
    await fanOutAll(env);
    const [c, b, a] = (await env.services.inbox.list(bea)).entries;
    if (!a || !b || !c) throw new Error("Expected three entries.");
    const old = new Date("2026-01-01T00:00:00Z");
    await env.db
      .update(notifications)
      .set({ createdAt: old })
      .where(sql`${notifications.id} in (${a.id}, ${b.id})`);
    await env.services.inbox.markRead(bea, { ids: [a.id, c.id] });

    const now = new Date("2026-04-02T00:00:00Z");
    expect(await env.services.inbox.cleanup(now)).toBe(1);
    expect(await env.services.inbox.cleanup(now)).toBe(0);
    const left = await env.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.userId, bea.userId));
    expect(left.map((row) => row.id).sort()).toEqual([b.id, c.id].sort());
  });

  test("entries from a project the user left are hidden, and read-only tokens cannot mark read", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const issue = await env.services.issues.create(ada, shop.id, { title: "One" });
    await env.services.comments.create(ada, issue.id, { body: "cc @Bea" });
    await fanOutAll(env);
    await expect(
      env.services.inbox.markRead({ ...bea, scopes: ["read"] }, { all: true }),
    ).rejects.toThrow(ForbiddenError);
    await env.services.memberships.remove(ada, shop.id, bea.userId);
    expect(await env.services.inbox.unreadCount(bea)).toBe(0);
    expect((await env.services.inbox.list(bea)).entries).toEqual([]);
  });

  test("an intake issue names the feedback form and never the reporter email", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const key = await env.services.intakeKeys.create(ada, shop.id, {
      name: "Site",
      allowedOrigins: ["https://shop.example.com"],
    });
    const intake = await env.services.intakeKeys.resolve(key.publicKey);
    if (!intake) throw new Error("The intake key did not resolve.");
    await env.services.issues.create(intake.actor, shop.id, {
      title: "Broken link",
      body: "Tell @Bea the footer link is broken.",
      reporterEmail: "secret.reporter@example.test",
    });
    await fanOutAll(env);
    const page = await env.services.inbox.list(bea);
    expect(page.entries.map((e) => [e.reason, e.actor])).toEqual([[
      "mentioned",
      "Someone using the feedback form",
    ]]);
    expect(JSON.stringify(page)).not.toContain("secret.reporter");
  });
});

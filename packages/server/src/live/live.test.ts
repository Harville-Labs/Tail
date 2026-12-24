import { describe, expect, test } from "bun:test";
import postgres from "postgres";
import type { JobPayload } from "../jobs/index.ts";
import { LIVE_CHANNEL } from "../services/live.ts";
import { createUser, testDatabaseUrl, useTestDatabase } from "../testing.ts";
import { createLiveHub, type LiveMessage } from "./hub.ts";
import { listenForChanges } from "./listen.ts";

async function until(check: () => boolean, what: string) {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

describe.skipIf(!testDatabaseUrl)("live updates", () => {
  const t = useTestDatabase();

  test("issue and comment changes announce only the project and issue ids", async () => {
    const env = t();
    const client = postgres(testDatabaseUrl ?? "", { max: 1, onnotice: () => {} });
    const payloads: string[] = [];
    try {
      await client.listen(LIVE_CHANNEL, (payload) => payloads.push(payload));
      const owner = await createUser(env.db);
      const project = await env.services.projects.create(owner, { key: "TAIL", name: "Tail" });
      const issue = await env.services.issues.create(owner, project.id, {
        title: "Secret title",
        body: "Secret body",
      });
      await env.services.issues.update(owner, issue.id, { version: 1, title: "Another secret" });
      await env.services.comments.create(owner, issue.id, { body: "Secret comment" });
      await until(() => payloads.length >= 3, "three announcements");

      const expected = { projectId: project.id, issueId: issue.id };
      expect(payloads.map((p) => JSON.parse(p))).toEqual([expected, expected, expected]);
      expect(payloads.join(" ")).not.toContain("Secret");

      await expect(
        env.services.issues.update(owner, issue.id, { version: 1, title: "Stale" }),
      ).rejects.toThrow("changed since you loaded it");
      await env.services.issues.remove(owner, issue.id);
      await until(() => payloads.length >= 4, "the delete announcement");
      await settle();
      expect(payloads.map((p) => JSON.parse(p))).toEqual([expected, expected, expected, expected]);
    } finally {
      await client.end();
    }
  });

  test("a user without access to a project hears nothing about it", async () => {
    const env = t();
    const alice = await createUser(env.db, { name: "Alice" });
    const bob = await createUser(env.db, { name: "Bob" });
    const shared = await env.services.projects.create(alice, { key: "ACME", name: "Acme" });
    const bobs = await env.services.projects.create(bob, { key: "BOB", name: "Bob" });
    const hub = createLiveHub({
      listen: (handlers) => listenForChanges(testDatabaseUrl ?? "", handlers),
      canWatch: (actor, projectId) => env.services.live.canWatch(actor, projectId),
    });
    try {
      await hub.ready;
      const heard = { alice: [] as LiveMessage[], bob: [] as LiveMessage[] };
      hub.subscribe(alice, { send: (m) => heard.alice.push(m), end: () => {} });
      hub.subscribe(bob, { send: (m) => heard.bob.push(m), end: () => {} });

      const acme = await env.services.issues.create(alice, shared.id, { title: "Acme only" });
      const own = await env.services.issues.create(bob, bobs.id, { title: "Bob only" });
      await until(() => heard.alice.length >= 1 && heard.bob.length >= 1, "both changes");
      await settle();

      expect(heard.alice).toEqual([{
        kind: "change",
        change: { projectId: shared.id, issueId: acme.id },
      }]);
      expect(heard.bob).toEqual([{
        kind: "change",
        change: { projectId: bobs.id, issueId: own.id },
      }]);

      await env.services.memberships.add(alice, shared.id, { email: bob.email, role: "member" });
      await env.services.comments.create(alice, acme.id, { body: "Can you look, @Bob?" });
      for (const job of await env.jobs.boss.findJobs("issue-event.fan-out")) {
        await env.services.inbox.fanOut(job.data as JobPayload<"issue-event.fan-out">);
      }
      await until(() => heard.bob.some((m) => m.kind === "inbox"), "the inbox change");
      await settle();
      expect(heard.bob.filter((m) => m.kind === "inbox")).toEqual([{ kind: "inbox" }]);
      expect(heard.alice.filter((m) => m.kind === "inbox")).toEqual([]);
    } finally {
      await hub.close();
    }
  });
});

import { describe, expect, test } from "bun:test";
import { BULK_LIMIT, type ProjectId } from "@tail/domain";
import { eq, sql } from "drizzle-orm";
import {
  bulkActions,
  emailAlerts,
  issueEvents,
  issues,
  notifications,
} from "../db/schema/index.ts";
import type { JobPayload } from "../jobs/index.ts";
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from "../testing.ts";
import { bulkService } from "./bulk.ts";
import { ConflictError } from "./errors.ts";

function at<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`No item ${i}.`);
  return item;
}

function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("Expected a value.");
  return value;
}

const MAIL_ENV = { SMTP_URL: "smtp://localhost:1025", MAIL_FROM: "Tail <tail@example.test>" };

async function drain<N extends "issue-event.fan-out" | "bulk-action.fan-out">(
  env: TestDb,
  name: N,
): Promise<JobPayload<N>[]> {
  const jobs = await env.jobs.boss.findJobs(name);
  for (const job of jobs) await env.jobs.boss.deleteJob(name, job.id);
  return jobs.map((job) => job.data as JobPayload<N>);
}

async function team(env: TestDb) {
  const ada = await createUser(env.db, { name: "Ada", emailVerified: true });
  const bea = await createUser(env.db, { name: "Bea", emailVerified: true });
  const rex = await createUser(env.db, { name: "Rex" });
  const shop = await env.services.projects.create(ada, { key: "SHOP", name: "Shop" });
  await env.services.memberships.add(ada, shop.id, { email: bea.email, role: "member" });
  await env.services.memberships.add(ada, shop.id, { email: rex.email, role: "reporter" });
  return { ada, bea, rex, shop };
}

async function file(
  env: TestDb,
  actor: Parameters<TestDb["services"]["issues"]["create"]>[0],
  projectId: ProjectId,
  n: number,
  extra = {},
) {
  const made = [];
  for (let i = 1; i <= n; i++) {
    made.push(
      await env.services.issues.create(actor, projectId, { title: `Issue ${i}`, ...extra }),
    );
  }
  return made;
}

describe.skipIf(!testDatabaseUrl)("bulk edit", () => {
  const t = useTestDatabase();

  test("changes every issue in one action, at its current version, recording one event each", async () => {
    const env = t();
    const { ada, shop } = await team(env);
    const made = await file(env, ada, shop.id, 3);
    await env.services.issues.update(ada, at(made, 0).id, { version: 1, title: "Edited first" });
    const moved = await env.services.bulk.update(ada, shop.id, {
      ids: made.map((i) => i.id),
      changes: { status: "Done", priority: "high" },
    });
    expect(moved.message).toBe("Updated 3 issues: status to Done, priority to high");
    expect([moved.changed, moved.unchanged, moved.skipped]).toEqual([3, 0, 0]);
    for (const issue of made) {
      const now = await env.services.issues.get(ada, issue.id);
      expect([now.status.name, now.priority]).toEqual(["Done", "high"]);
    }
    const events = await env.db
      .select()
      .from(issueEvents)
      .where(eq(issueEvents.bulkActionId, present(moved.bulkActionId)));
    expect(events).toHaveLength(3);
    expect(await drain(env, "issue-event.fan-out")).toHaveLength(3);
    expect(await drain(env, "bulk-action.fan-out")).toEqual([{
      bulkActionId: present(moved.bulkActionId),
    }]);
  });

  test("skips and reports issues the actor may not change, and changes the rest", async () => {
    const env = t();
    const { ada, bea, rex, shop } = await team(env);
    const other = await env.services.projects.create(bea, { key: "OTHER", name: "Other" });
    const [elsewhere] = await file(env, bea, other.id, 1);
    const made = await file(env, ada, shop.id, 2);
    const [epic] = await file(env, ada, shop.id, 1);
    await env.services.relations.setParent(ada, present(epic).id, { parentId: at(made, 0).id });

    const byReporter = await env.services.bulk.update(rex, shop.id, {
      ids: made.map((i) => i.id),
      changes: { status: "Done" },
    });
    expect(byReporter.message).toBe("Moved 0 issues to Done; 2 skipped: no permission");

    const mixed = await env.services.bulk.update(bea, shop.id, {
      ids: [at(made, 0).id, at(made, 1).id, present(elsewhere).id],
      changes: { parentId: present(epic).id },
    });
    expect(mixed.results.map((r) => [r.outcome, r.reason])).toEqual([
      ["skipped", "That parent is already a sub-issue of this issue, so it would make a loop."],
      ["changed", undefined],
      ["skipped", "not in this project"],
    ]);
    const second = await env.services.issues.get(ada, at(made, 1).id);
    expect(second.parent?.key).toBe(present(epic).key);
  });

  test("a failure partway rolls back every issue and the bulk action itself", async () => {
    const env = t();
    const { ada, shop } = await team(env);
    const made = await file(env, ada, shop.id, 3);
    const failing = bulkService({
      ...env,
      jobs: {
        ...env.jobs,
        enqueue: async (...args: Parameters<TestDb["jobs"]["enqueue"]>) => {
          if (args[0] === "bulk-action.fan-out") throw new Error("queue is down");
          return env.jobs.enqueue(...args);
        },
      },
    });
    await expect(
      failing.update(ada, shop.id, { ids: made.map((i) => i.id), changes: { priority: "urgent" } }),
    ).rejects.toThrow("queue is down");
    const priorities = await env.db.select({ p: issues.priority }).from(issues);
    expect(priorities.map((r) => r.p)).toEqual(["none", "none", "none"]);
    expect(await env.db.select().from(bulkActions)).toEqual([]);
  });

  test("a dry run reports what would change and changes nothing", async () => {
    const env = t();
    const { ada, shop } = await team(env);
    const made = await file(env, ada, shop.id, 2, { priority: "high" });
    const preview = await env.services.bulk.update(ada, shop.id, {
      ids: made.map((i) => i.id),
      changes: { priority: "high", type: "bug" },
      dryRun: true,
    });
    expect(preview.dryRun).toBe(true);
    expect(preview.bulkActionId).toBeNull();
    expect(preview.results[0]?.diff).toEqual({ type: { from: "task", to: "bug" } });
    expect((await env.services.issues.get(ada, at(made, 0).id)).type).toBe("task");
    expect(await env.db.select().from(bulkActions)).toEqual([]);
  });

  test("undo reverts exactly those fields on those issues, once, leaving newer edits", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    await env.services.labels.create(ada, shop.id, { name: "ui" });
    const made = await file(env, ada, shop.id, 3);
    const done = await env.services.bulk.update(ada, shop.id, {
      ids: made.map((i) => i.id),
      changes: { status: "Done", assigneeId: bea.userId, addLabels: ["ui"] },
    });
    const edited = await env.services.issues.get(ada, at(made, 2).id);
    await env.services.issues.update(ada, at(made, 2).id, {
      version: edited.version,
      assigneeId: null,
      title: "Renamed since",
    });

    await expect(env.services.bulk.undo(bea, present(done.bulkActionId))).rejects.toThrow(
      "not found",
    );
    const undone = await env.services.bulk.undo(ada, present(done.bulkActionId));
    expect(undone.message).toBe("Undid the change on 3 issues");
    for (const issue of made) {
      const now = await env.services.issues.get(ada, issue.id);
      expect([now.status.name, now.labels]).toEqual(["Triage", []]);
    }
    const last = await env.services.issues.get(ada, at(made, 2).id);
    expect([last.title, last.assignee]).toEqual(["Renamed since", null]);
    expect((await env.services.issues.get(ada, at(made, 0).id)).assignee).toBeNull();
    await expect(env.services.bulk.undo(ada, present(done.bulkActionId))).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  test("undo is refused once the window has passed", async () => {
    const env = t();
    const { ada, shop } = await team(env);
    const made = await file(env, ada, shop.id, 1);
    const done = await env.services.bulk.update(ada, shop.id, {
      ids: [at(made, 0).id],
      changes: { priority: "low" },
    });
    const later = new Date(Date.now() + 61_000);
    await expect(env.services.bulk.undo(ada, present(done.bulkActionId), later)).rejects.toThrow(
      "too late",
    );
  });

  test("a filter query resolves on the server and is refused above the cap", async () => {
    const env = t();
    const { ada, shop } = await team(env);
    await file(env, ada, shop.id, 3, { priority: "high" });
    await file(env, ada, shop.id, 2);
    const result = await env.services.bulk.update(ada, shop.id, {
      query: "priority=high",
      changes: { type: "bug" },
    });
    expect(result.changed).toBe(3);

    const statuses = await env.services.statuses.list(ada, shop.id);
    const triage = present(statuses.find((s) => s.category === "triage"));
    await env.db.execute(sql`
      insert into issues (project_id, number, title, status_id, source)
      select ${shop.id}, 100 + n, 'Filler', ${triage.id}, 'web' from generate_series(1, ${BULK_LIMIT}) n`);
    await expect(
      env.services.bulk.update(ada, shop.id, { query: "", changes: { type: "bug" } }),
    ).rejects.toThrow(
      `matches ${BULK_LIMIT + 5} issues, and a bulk action changes at most ${BULK_LIMIT}`,
    );
    await expect(
      env.services.bulk.update(ada, shop.id, { query: "q=Issue", changes: { type: "feature" } }),
    ).resolves.toMatchObject({ changed: 5 });
  });

  test("delete needs issue.delete on each issue", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const made = await file(env, ada, shop.id, 2);
    const refused = await env.services.bulk.remove(bea, shop.id, { ids: made.map((i) => i.id) });
    expect(refused.message).toBe("Deleted 0 issues; 2 skipped: no permission");
    const removed = await env.services.bulk.remove(ada, shop.id, { ids: made.map((i) => i.id) });
    expect(removed.message).toBe("Deleted 2 issues");
    expect(await env.db.select().from(issues)).toEqual([]);
  });
});

describe.skipIf(!testDatabaseUrl)("bulk edit notifications", () => {
  const t = useTestDatabase({ env: MAIL_ENV });

  test("each person gets one inbox entry and one email for the whole bulk action", async () => {
    const env = t();
    const { ada, bea, shop } = await team(env);
    const made = await file(env, ada, shop.id, 4, { assigneeId: bea.userId });
    await drain(env, "issue-event.fan-out");
    const moved = await env.services.bulk.update(ada, shop.id, {
      ids: made.map((i) => i.id),
      changes: { status: "Done" },
    });
    const [payload] = await drain(env, "bulk-action.fan-out");
    await env.services.inbox.fanOutBulk(present(payload));
    await env.services.inbox.fanOutBulk(present(payload));

    const entries = await env.db.select().from(notifications);
    expect(entries.map((e) => [e.userId, e.reason, e.bulkActionId])).toEqual([[
      bea.userId,
      "assigned",
      moved.bulkActionId,
    ]]);
    const inbox = await env.services.inbox.list(bea);
    expect(inbox.entries.map((e) => [e.actor, e.summary])).toEqual([[
      "Ada",
      "changed 4 issues: status to Done",
    ]]);
    const alerts = await env.db.select().from(emailAlerts);
    expect(alerts.map((a) => [a.userId, a.bulkActionId])).toEqual([[
      bea.userId,
      moved.bulkActionId,
    ]]);
    expect(await env.services.inbox.list(ada)).toEqual({ entries: [], nextCursor: null });
  });
});

import { describe, expect, test } from "bun:test";
import type { JobPayload } from "@tail/server";
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from "@tail/server/testing";
import { IssueDetail } from "./relation-schemas.ts";
import {
  addIssueRepository,
  createComment,
  createIssue,
  createMilestone,
  deleteIssue,
  deleteMilestone,
  getIssue,
  getMilestone,
  getProject,
  getTemplate,
  listComments,
  listIssueRepositories,
  listIssues,
  listLabels,
  listMembers,
  listMilestones,
  listMyIssues,
  listNotifications,
  listProjects,
  listStatuses,
  listTemplates,
  markNotificationsRead,
  updateIssue,
  updateMilestone,
} from "./resources.ts";
import {
  Comment,
  CommentList,
  ErrorBody,
  Issue,
  IssuePage,
  IssueRepositoryList,
  LabelList,
  MarkedRead,
  MemberList,
  Milestone,
  MilestoneList,
  MyIssuePage,
  NotificationPage,
  Project,
  ProjectList,
  StatusList,
  Template,
  TemplateList,
} from "./schemas.ts";
import { caller, documented } from "./testing.ts";

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: "Owner" });
  const outsider = await createUser(db, { name: "Outsider" });
  const project = await services.projects.create(owner, { key: "TAIL", name: "Tail" });
  const write = await services.apiTokens.create(owner, { name: "cli" });
  const read = await services.apiTokens.create(owner, { name: "ro", scopes: ["read"] });
  const other = await services.apiTokens.create(outsider, { name: "cli" });
  return { owner, project, token: write.token, readOnly: read.token, outsider: other.token };
}

describe.skipIf(!testDatabaseUrl)("REST API v1", () => {
  const t = useTestDatabase();
  const call = caller(() => t().services);
  const tail = { key: "TAIL" };

  test("a request without a valid bearer token is refused with a challenge", async () => {
    await setup(t());
    const missing = await call(listProjects, {});
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toBe("Bearer");
    expect((await documented(missing, ErrorBody)).error.code).toBe("unauthorized");
    const unknown = await call(listProjects, { token: "tail_pat_nope" });
    expect(unknown.status).toBe(401);
    expect(unknown.headers.get("www-authenticate")).toContain("invalid_token");
  });

  test("projects are listed and fetched by key, and hidden from outsiders", async () => {
    const { token, outsider } = await setup(t());
    const list = await documented(await call(listProjects, { token }), ProjectList);
    expect(list.projects.map((p) => `${p.key}:${p.role}`)).toEqual(["TAIL:owner"]);
    const one = await call(getProject, { token, params: { key: "tail" } });
    expect((await documented(one, Project)).name).toBe("Tail");
    expect((await call(listProjects, { token: outsider })).status).toBe(200);
    const hidden = await call(getProject, { token: outsider, params: tail });
    expect(hidden.status).toBe(404);
  });

  test("an issue round-trips through create, get, update, and delete", async () => {
    const { token } = await setup(t());
    const created = await call(createIssue, {
      method: "POST",
      token,
      params: tail,
      body: { title: "Crash on save", body: "Steps…", priority: "high" },
    });
    expect(created.status).toBe(201);
    expect(created.headers.get("location")).toBe("/api/v1/issues/TAIL-1");
    const issue = await documented(created, Issue);
    expect([
      issue.key,
      issue.status.name,
      issue.status.category,
      issue.priority,
      issue.source,
    ]).toEqual(["TAIL-1", "Triage", "triage", "high", "api"]);

    const fetched = await documented(
      await call(getIssue, { token, params: { key: "tail-1" } }),
      IssueDetail,
    );
    expect(fetched.title).toBe("Crash on save");
    expect(fetched.links).toEqual([]);

    const patched = await call(updateIssue, {
      method: "PATCH",
      token,
      params: { key: "TAIL-1" },
      body: { version: issue.version, status: "done" },
    });
    const updated = await documented(patched, Issue);
    expect([updated.status.name, updated.version, updated.closedAt === null]).toEqual([
      "Done",
      issue.version + 1,
      false,
    ]);

    const stale = await call(updateIssue, {
      method: "PATCH",
      token,
      params: { key: "TAIL-1" },
      body: { version: issue.version, title: "Lost update" },
    });
    expect(stale.status).toBe(409);
    expect((await documented(stale, ErrorBody)).error.code).toBe("conflict");

    const removed = await call(deleteIssue, { method: "DELETE", token, params: { key: "TAIL-1" } });
    expect(removed.status).toBe(204);
    expect((await call(getIssue, { token, params: { key: "TAIL-1" } })).status).toBe(404);
  });

  test("invalid input answers 422 with the fields at fault", async () => {
    const { token } = await setup(t());
    const response = await call(createIssue, {
      method: "POST",
      token,
      params: tail,
      body: { title: "", priority: "whenever" },
    });
    expect(response.status).toBe(422);
    const { error } = await documented(response, ErrorBody);
    expect(error.code).toBe("invalid");
    expect(error.issues?.map((i) => i.path).sort()).toEqual(["priority", "title"]);
  });

  test("a malformed or non-JSON body is refused before any service runs", async () => {
    const { token } = await setup(t());
    const post = { method: "POST", token, params: tail };
    const broken = await call(createIssue, { ...post, body: '{"title":' });
    expect(broken.status).toBe(400);
    const form = await call(createIssue, {
      ...post,
      body: "title=x",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(form.status).toBe(415);
  });

  test("a read-only token reads but cannot write", async () => {
    const { readOnly } = await setup(t());
    expect((await call(listIssues, { token: readOnly, params: tail })).status).toBe(200);
    const denied = await call(createIssue, {
      method: "POST",
      token: readOnly,
      params: tail,
      body: { title: "Nope" },
    });
    expect(denied.status).toBe(403);
    expect((await documented(denied, ErrorBody)).error.code).toBe("forbidden");
  });

  test("issues filter by query parameters and page with a cursor", async () => {
    const env = t();
    const { owner, project, token } = await setup(env);
    for (const title of ["Alpha bug", "Beta", "Gamma bug"]) {
      await env.services.issues.create(owner, project.id, { title, type: "bug" });
    }
    await env.services.issues.create(owner, project.id, { title: "Delta", status: "Done" });

    const page = (query: string) =>
      call(listIssues, { token, params: tail, path: `/api/v1/projects/TAIL/issues${query}` });
    const bugs = await documented(await page("?q=bug&type=bug,feature"), IssuePage);
    expect(bugs.issues.map((i) => i.title)).toEqual(["Gamma bug", "Alpha bug"]);
    const open = await documented(await page("?state=open&status=Triage&status=todo"), IssuePage);
    expect(open.issues.length).toBe(3);

    const first = await documented(await page("?limit=2"), IssuePage);
    expect(first.issues.map((i) => i.key)).toEqual(["TAIL-4", "TAIL-3"]);
    const second = await documented(await page(`?limit=2&cursor=${first.nextCursor}`), IssuePage);
    expect(second.issues.map((i) => i.key)).toEqual(["TAIL-2", "TAIL-1"]);
    expect(second.nextCursor).toBeNull();

    expect((await page("?status=nope")).status).toBe(422);
  });

  test("a milestone round-trips, and issues take it by title with a due date and estimate", async () => {
    const { token } = await setup(t());
    const created = await call(createMilestone, {
      method: "POST",
      token,
      params: tail,
      body: { title: "v1.0", dueDate: "2026-12-01" },
    });
    expect(created.status).toBe(201);
    const v1 = await documented(created, Milestone);
    expect(created.headers.get("location")).toBe(`/api/v1/milestones/${v1.id}`);
    const twice = await call(createMilestone, {
      method: "POST",
      token,
      params: tail,
      body: { title: "v1.0" },
    });
    expect(twice.status).toBe(409);

    const post = (title: string, extra: Record<string, unknown>) =>
      call(createIssue, { method: "POST", token, params: tail, body: { title, ...extra } });
    const late = await documented(
      await post("Late", { milestone: "v1.0", dueDate: "2026-11-20", estimate: 3 }),
      Issue,
    );
    expect([late.milestone?.title, late.milestone?.id, late.dueDate, late.estimate]).toEqual([
      "v1.0",
      v1.id,
      "2026-11-20",
      3,
    ]);
    await post("Soon", { dueDate: "2026-11-30" });
    await post("Undated", {});

    const page = (query: string) =>
      call(listIssues, { token, params: tail, path: `/api/v1/projects/TAIL/issues${query}` });
    const titles = async (query: string) =>
      (await documented(await page(query), IssuePage)).issues.map((i) => i.title);
    expect(await titles("?milestone=v1.0")).toEqual(["Late"]);
    expect(await titles("?milestone=none")).toEqual(["Undated", "Soon"]);
    expect(await titles("?due=overdue&today=2026-11-29")).toEqual(["Late"]);
    expect(await titles("?due=soon&today=2026-11-29")).toEqual(["Soon"]);
    expect(await titles("?sort=due")).toEqual(["Late", "Soon", "Undated"]);
    const first = await documented(await page("?sort=due&limit=2"), IssuePage);
    expect(await titles(`?sort=due&limit=2&cursor=${first.nextCursor}`)).toEqual(["Undated"]);
    expect((await page("?due=later")).status).toBe(422);

    const one = { token, params: { id: v1.id } };
    const fetched = await documented(await call(getMilestone, one), Milestone);
    expect(fetched.progress).toEqual({ total: 1, closed: 0, points: { total: 3, closed: 0 } });
    const closed = await call(updateMilestone, {
      ...one,
      method: "PATCH",
      body: { state: "closed" },
    });
    expect((await documented(closed, Milestone)).state).toBe("closed");
    const list = await documented(
      await call(listMilestones, { token, params: tail }),
      MilestoneList,
    );
    expect(list.milestones.map((m) => `${m.title}:${m.state}`)).toEqual(["v1.0:closed"]);

    const cleared = await call(updateIssue, {
      method: "PATCH",
      token,
      params: { key: late.key },
      body: { version: late.version, dueDate: null, estimate: null },
    });
    expect((await documented(cleared, Issue)).dueDate).toBeNull();
    expect((await call(deleteMilestone, { ...one, method: "DELETE" })).status).toBe(204);
    expect((await call(getMilestone, one)).status).toBe(404);
    const after = await documented(
      await call(getIssue, { token, params: { key: late.key } }),
      IssueDetail,
    );
    expect(after.milestone).toBeNull();
    expect((await call(getMilestone, { token, params: { id: "nope" } })).status).toBe(404);
  });

  test("templates are listed and fetched, and an issue takes a template with explicit fields winning", async () => {
    const env = t();
    const { owner, project, token } = await setup(env);
    const label = await env.services.labels.create(owner, project.id, { name: "bug" });
    const bug = await env.services.templates.create(owner, project.id, {
      name: "Bug report",
      titlePrefix: "[Bug] ",
      body: "## Steps",
      type: "bug",
      priority: "high",
      labelIds: [label.id],
    });
    const old = await env.services.templates.create(owner, project.id, { name: "Old" });
    await env.services.templates.update(owner, old.id, { archived: true });

    const list = await documented(await call(listTemplates, { token, params: tail }), TemplateList);
    expect(list.templates.map((x) => x.name)).toEqual(["Bug report"]);
    const all = await call(listTemplates, {
      token,
      params: tail,
      path: "/api/v1/projects/TAIL/templates?archived=true",
    });
    expect((await documented(all, TemplateList)).templates).toHaveLength(2);
    const one = await call(getTemplate, { token, params: { id: bug.id } });
    expect(await documented(one, Template)).toMatchObject({ titlePrefix: "[Bug] ", type: "bug" });

    const created = await call(createIssue, {
      method: "POST",
      token,
      params: tail,
      body: { title: "[Bug] Crash", priority: "low", templateId: bug.id },
    });
    expect(await documented(created, Issue)).toMatchObject({
      title: "[Bug] Crash",
      body: "## Steps",
      type: "bug",
      priority: "low",
      labels: [{ name: "bug" }],
    });
  });

  test("comments, labels, and members are listed per issue or project", async () => {
    const env = t();
    const { owner, project, token } = await setup(env);
    await env.services.labels.create(owner, project.id, {
      name: "bug",
      color: "#ff0000",
      description: "Something is broken",
    });
    await env.services.issues.create(owner, project.id, { title: "Discuss" });
    const params = { key: "TAIL-1" };

    const posted = await call(createComment, {
      method: "POST",
      token,
      params,
      body: { body: "Seen it too." },
    });
    expect(posted.status).toBe(201);
    expect((await documented(posted, Comment)).author?.name).toBe("Owner");
    const comments = await documented(await call(listComments, { token, params }), CommentList);
    expect(comments.comments.map((c) => c.body)).toEqual(["Seen it too."]);

    const labels = await documented(await call(listLabels, { token, params: tail }), LabelList);
    expect(labels.labels.map((l) => [l.name, l.color, l.description])).toEqual([[
      "bug",
      "#ff0000",
      "Something is broken",
    ]]);
    const statuses = await documented(
      await call(listStatuses, { token, params: tail }),
      StatusList,
    );
    expect(statuses.statuses.map((s) => [s.name, s.category])).toEqual([
      ["Triage", "triage"],
      ["Backlog", "backlog"],
      ["Todo", "unstarted"],
      ["In progress", "started"],
      ["In review", "review"],
      ["Done", "completed"],
      ["Canceled", "canceled"],
    ]);
    const members = await documented(await call(listMembers, { token, params: tail }), MemberList);
    expect(members.members.map((m) => [m.name, m.role])).toEqual([["Owner", "owner"]]);
  });

  test("an issue opens in the repositories it names and can be added to another", async () => {
    const env = t();
    const { owner, project, token } = await setup(env);
    for (const repo of ["acme/a", "acme/b"]) {
      await env.services.integrations.create(owner, project.id, {
        provider: "gitlab",
        repo,
        token: "test-token",
        pushNewIssues: true,
      });
    }
    const created = await call(createIssue, {
      method: "POST",
      token,
      params: tail,
      body: { title: "Only A", repositories: ["acme/a"] },
    });
    expect(created.status).toBe(201);
    const params = { key: "TAIL-1" };
    const listed = await documented(
      await call(listIssueRepositories, { token, params }),
      IssueRepositoryList,
    );
    expect(listed.repositories.map((r) => [r.repo, r.state])).toEqual([
      ["acme/a", "pending"],
      ["acme/b", "available"],
    ]);

    const added = await call(addIssueRepository, {
      method: "POST",
      token,
      params,
      body: { repository: "acme/b" },
    });
    const after = await documented(added, IssueRepositoryList);
    expect(after.repositories.map((r) => r.state)).toEqual(["pending", "pending"]);

    const unknown = await call(createIssue, {
      method: "POST",
      token,
      params: tail,
      body: { title: "Nowhere", repositories: ["acme/zzz"] },
    });
    expect(unknown.status).toBe(422);
    expect((await documented(unknown, ErrorBody)).error.message).toContain(
      "acme/zzz is not a repository connected to this project",
    );
  });

  test("the inbox lists, filters, and marks read; My issues spans your projects", async () => {
    const env = t();
    const { owner, project, token } = await setup(env);
    const bea = await createUser(env.db, { name: "Bea" });
    await env.services.memberships.add(owner, project.id, { email: bea.email, role: "member" });
    const beaToken = (await env.services.apiTokens.create(bea, { name: "cli" })).token;
    const beaReadOnly = (await env.services.apiTokens.create(bea, { name: "ro", scopes: ["read"] }))
      .token;
    const issue = await env.services.issues.create(owner, project.id, {
      title: "Crash on save",
      assigneeId: bea.userId,
    });
    await env.services.comments.create(owner, issue.id, { body: "Can you look, @Bea?" });
    for (const job of await env.jobs.boss.findJobs("issue-event.fan-out")) {
      await env.services.inbox.fanOut(job.data as JobPayload<"issue-event.fan-out">);
    }

    const page = await documented(
      await call(listNotifications, { token: beaToken, path: "/api/v1/notifications?limit=1" }),
      NotificationPage,
    );
    expect(page.notifications.map((n) => [n.reason, n.actor, n.summary, n.issue.key])).toEqual([[
      "mentioned",
      "Owner",
      "commented",
      "TAIL-1",
    ]]);
    expect(page.nextCursor).not.toBeNull();
    const [mention] = page.notifications;

    const refused = await call(markNotificationsRead, {
      method: "POST",
      token: beaReadOnly,
      body: { all: true },
    });
    expect(refused.status).toBe(403);
    const both = await call(markNotificationsRead, {
      method: "POST",
      token: beaToken,
      body: { ids: [mention?.id], all: true },
    });
    expect(both.status).toBe(422);
    const marked = await call(markNotificationsRead, {
      method: "POST",
      token: beaToken,
      body: { ids: [mention?.id] },
    });
    expect(await documented(marked, MarkedRead)).toEqual({ updated: 1 });
    const unread = await documented(
      await call(listNotifications, { token: beaToken, path: "/api/v1/notifications?unread=true" }),
      NotificationPage,
    );
    expect(unread.notifications.map((n) => n.summary)).toEqual(["opened the issue"]);
    expect((await call(listNotifications, { token })).status).toBe(200);

    const mine = await documented(
      await call(listMyIssues, { token: beaToken, path: "/api/v1/me/issues?view=assigned" }),
      MyIssuePage,
    );
    expect(mine.issues.map((i) => i.key)).toEqual(["TAIL-1"]);
    const reported = await documented(
      await call(listMyIssues, { token: beaToken, path: "/api/v1/me/issues?view=reported" }),
      MyIssuePage,
    );
    expect(reported).toEqual({ issues: [], nextCursor: null });
    const wrong = await call(listMyIssues, { token: beaToken, path: "/api/v1/me/issues?view=x" });
    expect(wrong.status).toBe(422);
  });
});

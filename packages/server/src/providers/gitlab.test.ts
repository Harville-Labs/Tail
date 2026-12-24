import { describe, expect, test } from "bun:test";
import recorded from "./fixtures/gitlab.json";
import { createGitLabProvider } from "./gitlab.ts";
import { type Exchange, replayFetch } from "./replay.ts";
import { ProviderError } from "./types.ts";

const exchanges = recorded as Exchange[];
const created = exchanges[0]?.body as { iid: number };
const n = String(created.iid);
const project = "/api/v4/projects/acme%2Fapp";
const issuePath = `${project}/issues/${n}`;
const tailId = "0193a0d2-0000-7000-8000-00000000000a";
const connection = {
  baseUrl: "https://gitlab.com",
  repo: "acme/app",
  auth: { kind: "token" as const, token: "glpat-x" },
};

function replaying(steps: readonly Exchange[]) {
  const replay = replayFetch(steps);
  return { ...replay, gitlab: createGitLabProvider({ fetch: replay.fetch }) };
}

const steps = (method: string, path: string) =>
  exchanges.filter((e) => e.method === method && e.path === path);

const step = (method: string, path: string, index = 0) => {
  const found = steps(method, path)[index];
  if (!found) throw new Error(`No recorded ${method} ${path}`);
  return found;
};

describe("GitLab provider against recorded responses", () => {
  test("creating an issue sends its fields with the token and maps the reply", async () => {
    const { gitlab, sent } = replaying([step("POST", `${project}/issues`)]);
    const issue = await gitlab.createIssue({
      connection,
      fields: {
        title: "Recorded issue",
        body: "Steps to reproduce",
        state: "open",
        labels: ["bug"],
        closeReason: null,
        milestone: null,
        dueDate: null,
        estimate: null,
      },
      tailId,
      copies: [],
      milestoneId: null,
    });
    expect(issue).toMatchObject({
      externalId: n,
      number: created.iid,
      url: `https://gitlab.com/acme/app/-/work_items/${n}`,
      fields: {
        title: "Recorded issue",
        body: "Steps to reproduce",
        state: "open",
        labels: ["bug"],
      },
      author: { name: "acme", url: "https://gitlab.com/acme" },
    });
    expect(sent[0]?.body).toEqual({
      title: "Recorded issue",
      description: `Steps to reproduce\n\n<!-- tail:${tailId} -->`,
      labels: "bug",
    });
    expect(sent[0]?.authorization).toBe("Bearer glpat-x");
  });

  test("creating a closed issue closes it after creating it", async () => {
    const closedCreate = step("POST", `${project}/issues`, 1);
    const closedIid = (closedCreate.body as { iid: number }).iid;
    const { gitlab, sent } = replaying([
      closedCreate,
      step("PUT", `${project}/issues/${closedIid}`),
    ]);
    const issue = await gitlab.createIssue({
      connection,
      fields: {
        title: "Recorded closed issue",
        body: "",
        state: "closed",
        labels: [],
        closeReason: null,
        milestone: null,
        dueDate: null,
        estimate: null,
      },
      tailId,
      copies: [],
      milestoneId: null,
    });
    expect(sent.map((r) => [r.method, r.body])).toEqual([
      [
        "POST",
        { title: "Recorded closed issue", description: `\n\n<!-- tail:${tailId} -->`, labels: "" },
      ],
      ["PUT", { state_event: "close" }],
    ]);
    expect(issue.fields.state).toBe("closed");
  });

  test("an update sends only the patched fields, and new label names come back", async () => {
    const { gitlab, sent } = replaying([step("PUT", issuePath)]);
    const issue = await gitlab.updateIssue({
      connection,
      externalId: n,
      patch: { title: "Recorded issue, edited", state: "closed", labels: ["bug", "ui"] },
      copies: [],
    });
    expect(sent[0]?.body).toEqual({
      title: "Recorded issue, edited",
      state_event: "close",
      labels: "bug,ui",
    });
    expect(issue.fields).toEqual({
      title: "Recorded issue, edited",
      body: "Steps to reproduce",
      state: "closed",
      milestone: null,
      dueDate: null,
      labels: ["bug", "ui"],
      assignees: [],
    });
  });

  test("copies in other repositories are written as a footer and stripped on read", async () => {
    const copies = ["https://github.com/acme/a/issues/12"];
    const footer = `\n\n<!-- tail:copies -->\nAlso tracked in: ${copies[0]}`;
    const put = step("PUT", issuePath);
    const withFooter = { ...put, body: { ...(put.body as object), description: `Steps${footer}` } };
    const { gitlab, sent } = replaying([step("POST", `${project}/issues`), withFooter]);
    const fields = {
      title: "Recorded issue",
      body: "Steps",
      state: "open" as const,
      labels: [],
      closeReason: null,
      milestone: null,
      dueDate: null,
      estimate: null,
    };
    await gitlab.createIssue({ connection, fields, tailId, copies, milestoneId: null });
    const updated = await gitlab.updateIssue({
      connection,
      externalId: n,
      patch: { body: "Steps" },
      copies,
    });
    expect(sent.map((r) => (r.body as { description?: string }).description)).toEqual([
      `Steps${footer}\n\n<!-- tail:${tailId} -->`,
      `Steps${footer}`,
    ]);
    expect(updated).toMatchObject({ fields: { body: "Steps" }, copies });
    expect(gitlab.issueUrlPrefix(connection)).toBe("https://gitlab.com/acme/app/-/issues/");
  });

  test("reopening sends reopen and an empty label list clears the labels", async () => {
    const recordedPut = step("PUT", issuePath);
    const { gitlab, sent } = replaying([recordedPut]);
    await gitlab.updateIssue({
      connection,
      externalId: n,
      patch: { state: "open", labels: [] },
      copies: [],
    });
    expect(sent[0]?.body).toEqual({ state_event: "reopen", labels: "" });
  });

  test("comments are created, edited, and listed without system notes", async () => {
    const notes = `${issuePath}/notes`;
    const createdNote = step("POST", notes);
    const noteId = String((createdNote.body as { id: number }).id);
    const { gitlab, sent, remaining } = replaying([
      createdNote,
      step("PUT", `${notes}/${noteId}`),
      step("GET", `${notes}?order_by=created_at&sort=asc&per_page=100&page=1`),
    ]);
    const comment = await gitlab.createComment({
      connection,
      issueExternalId: n,
      body: "Me too",
      tailId,
    });
    expect(comment).toMatchObject({
      externalId: noteId,
      issueExternalId: n,
      author: "acme",
      body: "Me too",
      url: `https://gitlab.com/acme/app/-/issues/${n}#note_${noteId}`,
    });
    const edited = await gitlab.updateComment({
      connection,
      issueExternalId: n,
      externalId: noteId,
      body: "Me too, edited",
    });
    expect(edited.body).toBe("Me too, edited");
    expect(sent[1]?.body).toEqual({ body: "Me too, edited" });
    const listed = await gitlab.listComments({ connection, issueExternalId: n });
    expect(listed.map((c) => [c.externalId, c.body])).toEqual([[noteId, "Me too, edited"]]);
    expect(remaining()).toBe(0);
  });

  test("reads an issue and the project listing", async () => {
    const { gitlab, remaining } = replaying([
      step("GET", issuePath),
      { ...step("GET", issuePath), path: `${issuePath}/links`, body: [] },
      step("GET", `${project}/issues?scope=all&order_by=updated_at&sort=asc&per_page=100&page=1`),
    ]);
    const issue = await gitlab.getIssue({ connection, externalId: n });
    expect(issue?.fields).toMatchObject({ title: "Recorded issue, edited", state: "closed" });
    const page = await gitlab.listIssuePage({ connection, since: null, page: 1, openOnly: false });
    expect(page.issues.map((item) => item.externalId)).toContain(n);
    expect(remaining()).toBe(0);
  });

  test("a listing page passes updated_after, the page number, and the open filter", async () => {
    const listing = step(
      "GET",
      `${project}/issues?scope=all&order_by=updated_at&sort=asc&per_page=100&page=1`,
    );
    const [first, second] = listing.body as unknown[];
    const since = new Date("2026-11-01T00:00:00.000Z");
    const query =
      "scope=all&order_by=updated_at&sort=asc&updated_after=2026-11-01T00%3A00%3A00.000Z&state=opened&per_page=100";
    const { gitlab, remaining } = replaying([{
      ...listing,
      path: `${project}/issues?${query}&page=2`,
      body: [first, second],
    }]);
    const page = await gitlab.listIssuePage({ connection, since, page: 2, openOnly: true });
    expect(page.issues).toHaveLength(2);
    expect(page.full).toBe(false);
    expect(remaining()).toBe(0);
  });

  test("confidential issues are skipped", async () => {
    const recordedGet = step("GET", issuePath);
    const confidential = { ...(recordedGet.body as object), confidential: true };
    const { gitlab } = replaying([{ ...recordedGet, body: confidential }]);
    expect(await gitlab.getIssue({ connection, externalId: n })).toBeNull();
  });

  test("a missing issue reads as null and a refused token as an auth error", async () => {
    const { gitlab } = replaying([
      step("GET", `${project}/issues/999999`),
      exchanges.find((e) => e.status === 401) as Exchange,
    ]);
    expect(await gitlab.getIssue({ connection, externalId: "999999" })).toBeNull();
    const refused = gitlab.getIssue({ connection, externalId: "1" });
    await expect(refused).rejects.toBeInstanceOf(ProviderError);
    await expect(refused).rejects.toMatchObject({ kind: "auth" });
  });

  test("a rate limit is reported with when to retry, and a 500 as unavailable", async () => {
    const { gitlab } = replaying([
      {
        method: "GET",
        path: `${project}/issues/1`,
        requestBody: null,
        status: 429,
        headers: { "retry-after": "30" },
        body: "Retry later",
      },
      {
        method: "GET",
        path: `${project}/issues/1`,
        requestBody: null,
        status: 500,
        headers: {},
        body: null,
      },
    ]);
    const before = Date.now();
    const limited = await gitlab.getIssue({ connection, externalId: "1" }).catch((e) => e);
    expect(limited.kind).toBe("rate_limited");
    expect(limited.retryAfter.getTime()).toBeGreaterThanOrEqual(before + 30_000);
    const down = await gitlab.getIssue({ connection, externalId: "1" }).catch((e) => e);
    expect(down).toMatchObject({ kind: "unavailable" });
  });

  test("self-managed requests go to the configured base URL and nested group paths", async () => {
    const recordedGet = step("GET", issuePath);
    const nested = "/gitlab/api/v4/projects/team%2Fsub%2Fapp";
    const { gitlab } = replaying([
      { ...recordedGet, path: `${nested}/issues/${n}` },
      { ...recordedGet, path: `${nested}/issues/${n}/links`, body: [] },
    ]);
    const selfManaged = {
      ...connection,
      baseUrl: "https://git.example.com/gitlab/",
      repo: "team/sub/app",
    };
    const issue = await gitlab.getIssue({ connection: selfManaged, externalId: n });
    expect(issue?.number).toBe(created.iid);
  });

  test("an id that is not a number is refused before any request", async () => {
    const { gitlab } = replaying([]);
    await expect(gitlab.getIssue({ connection, externalId: "../1" })).rejects.toMatchObject({
      kind: "invalid",
    });
  });
});

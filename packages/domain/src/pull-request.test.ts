import { describe, expect, test } from "bun:test";
import {
  type ClosingSyntax,
  findIssueReferences,
  PULL_REQUEST_STATES,
  type PullRequestLink,
  type PullRequestText,
  statusFromPullRequest,
} from "./pull-request.ts";
import { categoryRank, isClosedCategory, toWorkflow } from "./status.ts";
import { statusNamed, testWorkflow } from "./testing.ts";

const github: ClosingSyntax = {
  keywords: [
    "close",
    "closes",
    "closed",
    "fix",
    "fixes",
    "fixed",
    "resolve",
    "resolves",
    "resolved",
  ],
  case: "any",
  lists: false,
};
const gitlab: ClosingSyntax = {
  keywords: [
    ...["close", "closes", "closed", "closing", "fix", "fixes", "fixed", "fixing"],
    ...["resolve", "resolves", "resolved", "resolving"],
    ...["implement", "implements", "implemented", "implementing"],
  ],
  case: "first-letter",
  lists: true,
};
const home = { id: "app", repo: "acme/app", issueUrlPrefix: "https://github.com/acme/app/issues/" };
const scope = { home, others: [], projectKey: "TAIL" };

const text = (body: string, extra: Partial<PullRequestText> = {}): PullRequestText => ({
  title: "",
  body,
  sourceBranch: "main",
  ...extra,
});
const closed = (body: string, syntax = github) =>
  findIssueReferences(text(body), scope, syntax)
    .external.filter((r) => r.closes)
    .map((r) => r.number);

describe("findIssueReferences: closing keywords", () => {
  test("every GitHub keyword closes the issue it names", () => {
    for (const keyword of github.keywords) {
      expect(closed(`${keyword} #12`)).toEqual([12]);
    }
  });

  test("every GitLab keyword closes the issue it names", () => {
    for (const keyword of gitlab.keywords) {
      expect(closed(`${keyword} #12`, gitlab)).toEqual([12]);
    }
  });

  test("GitHub keywords match in any case, GitLab only with the first letter capitalized", () => {
    expect(closed("FIXES #3")).toEqual([3]);
    expect(closed("Fixes #3", gitlab)).toEqual([3]);
    expect(closed("FIXES #3", gitlab)).toEqual([]);
  });

  test("a keyword may take a colon and must be a whole word", () => {
    expect(closed("Closes: #4")).toEqual([4]);
    expect(closed("prefixes #4")).toEqual([]);
    expect(closed("fixes#4")).toEqual([]);
    expect(closed("fixes-up #4")).toEqual([]);
  });

  test("a mention without a keyword links nothing", () => {
    expect(findIssueReferences(text("See #5 and acme/app#6"), scope, github)).toEqual({
      external: [],
      tail: [],
    });
  });

  test("references name their repository", () => {
    expect(findIssueReferences(text("Fixes #3"), scope, github).external).toEqual([{
      repository: "app",
      number: 3,
      closes: true,
    }]);
  });

  test("the same repository by name or URL counts, other repositories do not", () => {
    expect(closed("Fixes ACME/App#7")).toEqual([7]);
    expect(closed("Fixes https://github.com/acme/app/issues/8")).toEqual([8]);
    expect(closed("Fixes other/app#9")).toEqual([]);
    expect(closed("Fixes https://github.com/other/app/issues/9")).toEqual([]);
    expect(closed("Fixes https://github.com/acme/app/pull/9")).toEqual([]);
  });

  test("another repository connected to the project counts by name or URL", () => {
    const api = {
      id: "api",
      repo: "acme/api",
      issueUrlPrefix: "https://github.com/acme/api/issues/",
    };
    const web = {
      id: "web",
      repo: "group/web",
      issueUrlPrefix: "https://gitlab.com/group/web/-/issues/",
    };
    const wide = { home, others: [api, web], projectKey: "TAIL" };
    const refs = findIssueReferences(
      text(
        "Fixes acme/api#12. Fixes https://gitlab.com/group/web/-/issues/5. Fixes #2. Fixes other/app#9",
      ),
      wide,
      github,
    );
    expect(refs.external).toEqual([
      { repository: "app", number: 2, closes: true },
      { repository: "api", number: 12, closes: true },
      { repository: "web", number: 5, closes: true },
    ]);
  });

  test("GitHub needs a keyword per issue, GitLab takes a list", () => {
    const body = "Closes #1, #2 and #3";
    expect(closed(body)).toEqual([1]);
    expect(closed(body, gitlab)).toEqual([1, 2, 3]);
    expect(closed("Closes #1, closes #2")).toEqual([1, 2]);
    expect(closed("Closes issue #1 and issues #2", gitlab)).toEqual([1, 2]);
    expect(closed("Closes #1, other/app#2, #3", gitlab)).toEqual([1, 3]);
  });

  test("numbers must be whole, positive, and not part of a longer token", () => {
    expect(closed("Fixes #0")).toEqual([]);
    expect(closed("Fixes #12abc")).toEqual([]);
    expect(closed("Fixes #12.")).toEqual([12]);
    expect(closed("(fixes #12)")).toEqual([12]);
  });

  test("only the description closes issues, not the title or branch", () => {
    const refs = findIssueReferences(
      text("", { title: "Fixes #1", sourceBranch: "fixes-#2" }),
      scope,
      github,
    );
    expect(refs.external).toEqual([]);
  });

  test("a closing keyword before a Tail key closes that Tail issue", () => {
    const refs = findIssueReferences(text("Fixes TAIL-12"), scope, github);
    expect(refs).toEqual({ external: [], tail: [{ number: 12, closes: true }] });
  });
});

describe("findIssueReferences: Tail keys", () => {
  test("a key in the title, body, or branch links without closing", () => {
    const refs = findIssueReferences(
      text("Part of TAIL-2", { title: "TAIL-1: crash", sourceBranch: "feat/tail-3-crash" }),
      scope,
      github,
    );
    expect(refs.tail).toEqual([
      { number: 1, closes: false },
      { number: 2, closes: false },
      { number: 3, closes: false },
    ]);
  });

  test("keys of other projects, lowercase keys outside the branch, and partial words do not count", () => {
    const refs = findIssueReferences(
      text("OTHER-1 tail-2 RETAIL-3 TAIL-04 TAIL-5x", { title: "TAIL_6" }),
      scope,
      github,
    );
    expect(refs.tail).toEqual([{ number: 5, closes: false }]);
  });

  test("a key mentioned twice is one reference, closing if any mention closes", () => {
    const refs = findIssueReferences(
      text("TAIL-9 again. Resolves TAIL-9", { title: "TAIL-9" }),
      scope,
      github,
    );
    expect(refs.tail).toEqual([{ number: 9, closes: true }]);
  });
});

const link = (state: PullRequestLink["state"], closes = false): PullRequestLink => ({
  state,
  closes,
});

describe("statusFromPullRequest", () => {
  const links = PULL_REQUEST_STATES.flatMap((state) => [link(state, false), link(state, true)]);
  const previous = [null, ...links];
  const workflow = testWorkflow([
    { name: "QA", category: "review" },
    { name: "Shipped", category: "completed" },
    { name: "Ready", category: "unstarted" },
  ]);
  const named = (name: string) => statusNamed(workflow.statuses, name);
  const rank = (s: { category: Parameters<typeof categoryRank>[0] }) => categoryRank(s.category);

  test("never moves an issue backwards by category or out of a closed category", () => {
    for (const status of workflow.statuses) {
      for (const before of previous) {
        for (const next of links) {
          const moved = statusFromPullRequest(workflow, status, before, next);
          if (moved === null) continue;
          expect(isClosedCategory(status.category)).toBe(false);
          expect(rank(moved)).toBeGreaterThan(rank(status));
        }
      }
    }
  });

  test("an unchanged link moves nothing", () => {
    for (const status of workflow.statuses) {
      for (const next of links) {
        expect(statusFromPullRequest(workflow, status, { ...next }, next)).toBeNull();
      }
    }
  });

  test("a ready pull request moves an issue before review to the review default", () => {
    for (const status of workflow.statuses) {
      const expected = rank(status) < rank(named("In review")) ? named("In review") : null;
      expect(statusFromPullRequest(workflow, status, null, link("open"))).toBe(expected);
      expect(statusFromPullRequest(workflow, status, link("draft"), link("open", true))).toBe(
        expected,
      );
    }
    expect(statusFromPullRequest(workflow, named("QA"), null, link("open"))).toBeNull();
  });

  test("with no review status, a ready pull request moves the issue to the started default", () => {
    const noReview = testWorkflow([], { without: ["In review"] });
    const of = (name: string) => statusNamed(noReview.statuses, name);
    expect(statusFromPullRequest(noReview, of("Todo"), null, link("open"))).toBe(of("In progress"));
    expect(statusFromPullRequest(noReview, of("In progress"), null, link("open"))).toBeNull();
    const neither = testWorkflow([], { without: ["In review", "In progress"] });
    const todo = statusNamed(neither.statuses, "Todo");
    expect(statusFromPullRequest(neither, todo, null, link("open"))).toBeNull();
  });

  test("a merged pull request that closes the issue moves it to the completed default", () => {
    for (const status of workflow.statuses) {
      const expected = isClosedCategory(status.category) ? null : named("Done");
      expect(
        statusFromPullRequest(workflow, status, link("open", true), link("merged", true)),
      ).toBe(expected);
      expect(statusFromPullRequest(workflow, status, null, link("merged", true))).toBe(expected);
    }
  });

  test("a renamed review default is still the target", () => {
    const renamed = toWorkflow(
      workflow.statuses.map((s) => (s.name === "In review" ? { ...s, name: "Code review" } : s)),
    );
    const moved = statusFromPullRequest(renamed, named("Todo"), null, link("open"));
    expect(moved?.name).toBe("Code review");
  });

  test("drafts, closed pull requests, and merges that do not close change nothing", () => {
    for (const status of workflow.statuses) {
      for (const before of previous) {
        for (const next of [
          link("draft"),
          link("draft", true),
          link("closed"),
          link("closed", true),
          link("merged"),
        ]) {
          expect(statusFromPullRequest(workflow, status, before, next)).toBeNull();
        }
      }
    }
  });
});

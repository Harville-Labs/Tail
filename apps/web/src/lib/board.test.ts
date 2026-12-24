import { describe, expect, test } from "bun:test";
import { statusNamed, testStatuses } from "@tail/domain/testing";
import {
  byCategory,
  issuesByCategory,
  moveCard,
  neighbourStatus,
  settleMove,
  shiftCount,
  showsCategoryHeading,
  toColumns,
} from "./board.ts";

const statuses = testStatuses([{ name: "QA", category: "review" }]);
const s = (name: string) => statusNamed(statuses, name);
const card = (id: string, status: string, number: number, dueDate: string | null = null) => ({
  id,
  status: s(status),
  version: 1,
  number,
  dueDate,
});

describe("board", () => {
  test("groups cards into one column per status, newest first", () => {
    const columns = toColumns(statuses, [
      card("a", "Todo", 1),
      card("b", "Todo", 3),
      card("c", "Done", 2),
    ]);
    expect([...columns.keys()]).toEqual(statuses.map((x) => x.id));
    expect(columns.get(s("Todo").id)?.map((c) => c.id)).toEqual(["b", "a"]);
    expect(columns.get(s("Done").id)?.map((c) => c.id)).toEqual(["c"]);
    expect(columns.get(s("QA").id)).toEqual([]);
  });

  test("sorted by due date, the soonest comes first and undated cards come last", () => {
    const columns = toColumns(
      statuses,
      [
        card("a", "Todo", 1, "2026-12-10"),
        card("b", "Todo", 2),
        card("c", "Todo", 3, "2026-12-01"),
        card("d", "Todo", 4),
      ],
      "due",
    );
    expect(columns.get(s("Todo").id)?.map((c) => c.id)).toEqual(["c", "a", "d", "b"]);
  });

  test("a milestone groups its issues by category in board order, newest first in a status", () => {
    const groups = issuesByCategory(statuses, [
      card("a", "Done", 1),
      card("b", "Todo", 2),
      card("c", "QA", 3),
      card("d", "Todo", 4),
    ]);
    expect(groups.map((g) => `${g.category}:${g.issues.map((i) => i.id).join("")}`)).toEqual([
      "unstarted:db",
      "review:c",
      "completed:a",
    ]);
  });

  test("columns are grouped by category, and an empty category has no group", () => {
    const groups = byCategory(statuses.filter((x) => x.name !== "In progress"));
    expect(groups.map((g) => [g.category, g.statuses.map((x) => x.name)])).toEqual([
      ["triage", ["Triage"]],
      ["backlog", ["Backlog"]],
      ["unstarted", ["Todo"]],
      ["review", ["In review", "QA"]],
      ["completed", ["Done"]],
      ["canceled", ["Canceled"]],
    ]);
  });

  test("a category heading shows only when it adds something to its columns", () => {
    const shown = byCategory(statuses).map((g) => [g.category, showsCategoryHeading(g)]);
    expect(shown).toEqual([
      ["triage", false],
      ["backlog", false],
      ["unstarted", true],
      ["started", true],
      ["review", true],
      ["completed", true],
      ["canceled", false],
    ]);
    expect(showsCategoryHeading({ category: "review", statuses: [{ name: "review" }] })).toBe(
      false,
    );
    expect(showsCategoryHeading({ category: "started", statuses: [] })).toBe(true);
  });

  test("neighbour status follows board order and stops at the edges", () => {
    expect(neighbourStatus(statuses, s("In review").id, 1)).toBe(s("QA"));
    expect(neighbourStatus(statuses, s("Todo").id, -1)).toBe(s("Backlog"));
    expect(neighbourStatus(statuses, s("Triage").id, -1)).toBeNull();
    expect(neighbourStatus(statuses, s("Canceled").id, 1)).toBeNull();
  });

  test("moving a card changes only that card, and a no-op move keeps the array", () => {
    const cards = [card("a", "Todo", 1), card("b", "Todo", 2)];
    const moved = moveCard(cards, "a", s("Done"));
    expect(moved.map((c) => c.status.name)).toEqual(["Done", "Todo"]);
    expect(moveCard(cards, "a", s("Todo"))).toBe(cards);
    expect(moveCard(cards, "missing", s("Done"))).toBe(cards);
  });

  test("a confirmed move keeps the new status and takes the server version", () => {
    const before = card("a", "Todo", 1);
    const moved = moveCard([before], "a", s("Done"));
    expect(settleMove(moved, before, { kind: "moved", version: 2 })).toEqual([{
      ...before,
      status: s("Done"),
      version: 2,
    }]);
  });

  test("a conflicting or failed move puts the card back", () => {
    const before = card("a", "Todo", 1);
    const moved = moveCard([before], "a", s("Done"));
    expect(settleMove(moved, before, { kind: "conflict", message: "stale" })).toEqual([before]);
    expect(settleMove(moved, before, { kind: "failed", message: "offline" })).toEqual([before]);
  });

  test("a move takes one from the old column count and adds one to the new", () => {
    const counts = { todo: 30, done: 200, qa: 0 };
    const moved = shiftCount(counts, "todo", "done");
    expect(moved).toEqual({ todo: 29, done: 201, qa: 0 });
    expect(counts.todo).toBe(30);
    expect(shiftCount(moved, "done", "todo")).toEqual(counts);
    expect(shiftCount(counts, "todo", "todo")).toEqual(counts);
  });
});

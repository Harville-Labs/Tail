import { describe, expect, test } from "bun:test";
import { mergeComment } from "./comment-sync.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 10, 29, 12, minute));
const side = (body: string, minute: number) => ({ fields: { body }, updatedAt: at(minute) });

describe("mergeComment", () => {
  test("an unchanged comment writes nothing to either side", () => {
    const result = mergeComment({ body: "a" }, side("a", 1), side("a", 2));
    expect(result).toEqual({ toLocal: {}, toRemote: {}, nextBase: { body: "a" }, conflicts: [] });
  });

  test("an edit on the provider comes into Tail", () => {
    const result = mergeComment({ body: "a" }, side("a", 1), side("b", 2));
    expect(result.toLocal).toEqual({ body: "b" });
    expect(result.toRemote).toEqual({});
    expect(result.nextBase).toEqual({ body: "b" });
  });

  test("an edit in Tail goes to the provider", () => {
    const result = mergeComment({ body: "a" }, side("b", 1), side("a", 2));
    expect(result.toRemote).toEqual({ body: "b" });
    expect(result.toLocal).toEqual({});
  });

  test("the same edit on both sides is no conflict", () => {
    const result = mergeComment({ body: "a" }, side("b", 1), side("b", 2));
    expect(result).toEqual({ toLocal: {}, toRemote: {}, nextBase: { body: "b" }, conflicts: [] });
  });

  test("different edits on both sides keep the later one and record the conflict", () => {
    const remoteLater = mergeComment({ body: "a" }, side("tail", 1), side("provider", 2));
    expect(remoteLater.toLocal).toEqual({ body: "provider" });
    expect(remoteLater.conflicts).toEqual([{
      field: "body",
      local: "tail",
      remote: "provider",
      winner: "remote",
    }]);
    const localLater = mergeComment({ body: "a" }, side("tail", 3), side("provider", 2));
    expect(localLater.toRemote).toEqual({ body: "tail" });
    expect(localLater.conflicts[0]?.winner).toBe("local");
  });

  test("Tail wins an exact tie", () => {
    const result = mergeComment({ body: "a" }, side("tail", 2), side("provider", 2));
    expect(result.toRemote).toEqual({ body: "tail" });
  });
});

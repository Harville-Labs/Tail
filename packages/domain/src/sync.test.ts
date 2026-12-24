import { describe, expect, test } from "bun:test";
import { merge, normalizeLabels, type RemoteSide, SyncedFields, type SyncSide } from "./sync.ts";

const base: SyncedFields = {
  title: "Crash",
  body: "It crashes",
  state: "open",
  closeReason: null,
  labels: ["bug"],
  milestone: null,
  dueDate: null,
  estimate: null,
};
const earlier = new Date("2026-11-01T10:00:00Z");
const later = new Date("2026-11-01T10:05:00Z");

function side(fields: Partial<SyncedFields>, updatedAt: Date): SyncSide {
  return { fields: { ...base, ...fields }, updatedAt };
}

describe("merge", () => {
  test("nothing changed on either side is a no-op", () => {
    const result = merge(base, side({}, earlier), side({}, later));
    expect(result).toEqual({ toLocal: {}, toRemote: {}, nextBase: base, conflicts: [] });
  });

  test("a local-only change is pushed to the remote", () => {
    const result = merge(base, side({ title: "Crash on save" }, later), side({}, earlier));
    expect(result.toRemote).toEqual({ title: "Crash on save" });
    expect(result.toLocal).toEqual({});
    expect(result.nextBase.title).toBe("Crash on save");
  });

  test("a remote-only change is pulled locally even when the local side is newer", () => {
    const result = merge(base, side({}, later), side({ state: "closed" }, earlier));
    expect(result.toLocal).toEqual({ state: "closed" });
    expect(result.toRemote).toEqual({});
    expect(result.conflicts).toEqual([]);
  });

  test("both sides changing a field to the same value is a no-op", () => {
    const result = merge(base, side({ body: "Same" }, earlier), side({ body: "Same" }, later));
    expect(result.toLocal).toEqual({});
    expect(result.toRemote).toEqual({});
    expect(result.nextBase.body).toBe("Same");
  });

  test("both sides changing a field differently takes the later side and records the conflict", () => {
    const remoteWins = merge(base, side({ title: "L" }, earlier), side({ title: "R" }, later));
    expect(remoteWins.toLocal).toEqual({ title: "R" });
    expect(remoteWins.toRemote).toEqual({});
    expect(remoteWins.conflicts).toEqual([{
      field: "title",
      local: "L",
      remote: "R",
      winner: "remote",
    }]);

    const localWins = merge(base, side({ title: "L" }, later), side({ title: "R" }, earlier));
    expect(localWins.toRemote).toEqual({ title: "L" });
    expect(localWins.toLocal).toEqual({});
    expect(localWins.conflicts[0]?.winner).toBe("local");
  });

  test("Tail wins a conflict when both timestamps are equal", () => {
    const result = merge(base, side({ body: "L" }, earlier), side({ body: "R" }, earlier));
    expect(result.toRemote).toEqual({ body: "L" });
    expect(result.conflicts[0]?.winner).toBe("local");
  });

  test("fields merge independently, so edits to different fields both survive", () => {
    const result = merge(
      base,
      side({ title: "New title" }, earlier),
      side({ labels: ["bug", "p1"] }, later),
    );
    expect(result.toRemote).toEqual({ title: "New title" });
    expect(result.toLocal).toEqual({ labels: ["bug", "p1"] });
    expect(result.nextBase).toEqual({ ...base, title: "New title", labels: ["bug", "p1"] });
  });

  test("labels compare as sets, ignoring order and duplicates", () => {
    const b = { ...base, labels: ["a", "b"] };
    const result = merge(
      b,
      side({ labels: ["b", "a", "a"] }, later),
      side({ labels: ["b", "a"] }, earlier),
    );
    expect(result.toLocal).toEqual({});
    expect(result.toRemote).toEqual({});
    expect(result.nextBase.labels).toEqual(["a", "b"]);
  });

  test("the webhook echo of a change Tail pushed is a no-op", () => {
    const pushed = merge(base, side({ title: "Edited in Tail" }, later), side({}, earlier));
    const echo = merge(
      pushed.nextBase,
      side({ title: "Edited in Tail" }, later),
      side({ title: "Edited in Tail" }, new Date("2026-11-01T10:06:00Z")),
    );
    expect(echo.toLocal).toEqual({});
    expect(echo.toRemote).toEqual({});
  });

  test("applying the patches makes both sides equal the next base, for every combination", () => {
    const values = ["x", "y", "z"] as const;
    for (const b of values) {
      for (const l of values) {
        for (const r of values) {
          for (const [lt, rt] of [
            [earlier, later],
            [later, earlier],
            [earlier, earlier],
          ] as const) {
            const start = { ...base, title: b };
            const local = side({ title: l }, lt);
            const remote = side({ title: r }, rt);
            const result = merge(start, local, remote);
            const newLocal = { ...local.fields, ...result.toLocal };
            const newRemote = { ...remote.fields, ...result.toRemote };
            expect(newLocal).toEqual(result.nextBase);
            expect(newRemote).toEqual(result.nextBase);
            expect(merge(result.nextBase, side(newLocal, lt), side(newRemote, rt))).toEqual({
              toLocal: {},
              toRemote: {},
              nextBase: result.nextBase,
              conflicts: [],
            });
            const conflict = l !== b && r !== b && l !== r;
            expect(result.conflicts.length).toBe(conflict ? 1 : 0);
          }
        }
      }
    }
  });
});

/** A provider that, like GitHub, has no due date or estimate on issues. */
function withoutPlanning(fields: Partial<SyncedFields>, updatedAt: Date): RemoteSide {
  const { dueDate: _d, estimate: _e, ...carried } = { ...base, ...fields };
  return { fields: carried, updatedAt };
}

describe("merge with planning fields", () => {
  test("a field the provider does not carry keeps the Tail value, sends nothing, and never conflicts", () => {
    const start = { ...base, dueDate: "2026-12-01", estimate: 3 };
    const result = merge(
      start,
      side({ dueDate: "2026-12-05", estimate: 5 }, earlier),
      withoutPlanning({ title: "Renamed" }, later),
    );
    expect(result.toRemote).toEqual({});
    expect(result.toLocal).toEqual({ title: "Renamed" });
    expect(result.conflicts).toEqual([]);
    expect(result.nextBase).toEqual({
      ...start,
      title: "Renamed",
      dueDate: "2026-12-05",
      estimate: 5,
    });
  });

  test("a field the provider does not carry is never cleared in Tail", () => {
    const result = merge(
      { ...base, dueDate: "2026-12-01" },
      side({ dueDate: "2026-12-01" }, later),
      withoutPlanning({}, later),
    );
    expect(result.toLocal).toEqual({});
    expect(result.nextBase.dueDate).toBe("2026-12-01");
  });

  test("due date, estimate, and milestone sync both ways like any field", () => {
    const pulled = merge(
      base,
      side({}, later),
      side({ dueDate: "2026-12-24", estimate: 8, milestone: "v1.0" }, earlier),
    );
    expect(pulled.toLocal).toEqual({ dueDate: "2026-12-24", estimate: 8, milestone: "v1.0" });
    const pushed = merge(base, side({ milestone: "v2.0", estimate: 0 }, earlier), side({}, later));
    expect(pushed.toRemote).toEqual({ milestone: "v2.0", estimate: 0 });
  });

  test("milestones match by title, so the same title on both sides is no change", () => {
    const result = merge(
      { ...base, milestone: "v1.0" },
      side({ milestone: "v1.1" }, earlier),
      side({ milestone: "v1.1" }, later),
    );
    expect(result.toLocal).toEqual({});
    expect(result.toRemote).toEqual({});
    expect(result.nextBase.milestone).toBe("v1.1");
  });

  test("a close as not planned is pulled with its reason", () => {
    const result = merge(
      base,
      side({}, later),
      side({ state: "closed", closeReason: "not_planned" }, earlier),
    );
    expect(result.toLocal).toEqual({ state: "closed", closeReason: "not_planned" });
  });

  test("a provider without close reasons gets the close and nothing else", () => {
    const { closeReason: _c, ...noReason } = { ...base, state: "closed" as const };
    const result = merge(base, side({ state: "closed", closeReason: "not_planned" }, later), {
      fields: noReason,
      updatedAt: earlier,
    });
    expect(result.toRemote).toEqual({});
    expect(result.toLocal).toEqual({});
    const closing = merge(base, side({ state: "closed", closeReason: "not_planned" }, later), {
      fields: (({ closeReason: _r, ...rest }) => rest)(base),
      updatedAt: earlier,
    });
    expect(closing.toRemote).toEqual({ state: "closed" });
    expect(closing.nextBase).toEqual({ ...base, state: "closed", closeReason: "not_planned" });
  });

  test("a reopen wins over a close reason changed on the other side, and drops the reason", () => {
    const closed = { ...base, state: "closed" as const, closeReason: "completed" as const };
    const result = merge(
      closed,
      side({ state: "open", closeReason: null }, later),
      side({ state: "closed", closeReason: "not_planned" }, earlier),
    );
    expect(result.nextBase.state).toBe("open");
    expect(result.nextBase.closeReason).toBeNull();
    expect(result.toRemote).toEqual({ state: "open" });
    expect(result.toLocal).toEqual({});
    expect(result.conflicts).toEqual([]);
  });

  test("a base stored before the planning fields existed parses with them empty", () => {
    const old = SyncedFields.parse({ title: "T", body: "", state: "open", labels: [] });
    expect(old).toEqual({ ...base, title: "T", body: "", labels: [] });
  });
});

describe("normalizeLabels", () => {
  test("sorts and removes duplicates", () => {
    expect(normalizeLabels(["b", "a", "b"])).toEqual(["a", "b"]);
  });
});

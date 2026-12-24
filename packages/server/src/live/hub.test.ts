import { describe, expect, test } from "bun:test";
import { IssueId, ProjectId, type UserActor, UserId } from "@tail/domain";
import { createLiveHub, type LiveFeedHandlers, type LiveMessage } from "./hub.ts";

const user = (id: string): UserActor => ({
  kind: "user",
  userId: UserId.parse(id),
  instanceRole: "user",
  via: "web",
  scopes: ["read", "write"],
});
const alice = user("01900000-0000-7000-8000-000000000001");
const bob = user("01900000-0000-7000-8000-000000000002");
const projectA = ProjectId.parse("01900000-0000-7000-8000-0000000000a1");
const issue = IssueId.parse("01900000-0000-7000-8000-0000000000b1");

function setup(readers: Map<string, Set<string>>, options: { maxPerUser?: number } = {}) {
  let handlers: LiveFeedHandlers | undefined;
  let clock = 0;
  let checks = 0;
  const hub = createLiveHub({
    listen: async (h) => {
      handlers = h;
      return { close: async () => {} };
    },
    canWatch: async (actor, projectId) => {
      checks += 1;
      return readers.get(projectId)?.has(actor.userId) ?? false;
    },
    accessTtlMs: 1000,
    now: () => clock,
    ...options,
  });
  const inbox = (actor: UserActor) => {
    const messages: LiveMessage[] = [];
    const subscription = hub.subscribe(actor, {
      send: (message) => messages.push(message),
      end: () => messages.push({ kind: "resync" }),
    });
    return { messages, subscription };
  };
  const feed = () => {
    if (!handlers) throw new Error("The hub is not listening.");
    return handlers;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    hub,
    inbox,
    feed,
    settle,
    advance: (ms: number) => {
      clock += ms;
    },
    checks: () => checks,
  };
}

describe("live hub", () => {
  test("sends a change only to users who may read its project", async () => {
    const s = setup(new Map([[projectA, new Set([alice.userId])]]));
    const a = s.inbox(alice);
    const b = s.inbox(bob);
    s.feed().change({ projectId: projectA, issueId: issue });
    await s.settle();
    expect(a.messages).toEqual([{
      kind: "change",
      change: { projectId: projectA, issueId: issue },
    }]);
    expect(b.messages).toEqual([]);
  });

  test("sends an inbox change only to the user whose inbox it is, with no content", async () => {
    const s = setup(new Map());
    const a = s.inbox(alice);
    const b = s.inbox(bob);
    s.feed().inbox({ userId: alice.userId });
    await s.settle();
    expect(a.messages).toEqual([{ kind: "inbox" }]);
    expect(b.messages).toEqual([]);
    expect(s.checks()).toBe(0);
  });

  test("reuses an access answer until it expires, so a removed member stops hearing", async () => {
    const readers = new Map([[projectA, new Set<string>([alice.userId])]]);
    const s = setup(readers);
    const a = s.inbox(alice);
    s.feed().change({ projectId: projectA, issueId: issue });
    s.feed().change({ projectId: projectA, issueId: issue });
    await s.settle();
    expect(s.checks()).toBe(1);
    readers.set(projectA, new Set());
    s.advance(1000);
    s.feed().change({ projectId: projectA, issueId: issue });
    await s.settle();
    expect(a.messages).toHaveLength(2);
    expect(s.checks()).toBe(2);
  });

  test("bounds live connections per user and frees a slot on close", () => {
    const s = setup(new Map(), { maxPerUser: 2 });
    const first = s.inbox(alice);
    s.inbox(alice);
    expect(s.inbox(alice).subscription).toBeNull();
    expect(s.inbox(bob).subscription).not.toBeNull();
    first.subscription?.close();
    expect(s.inbox(alice).subscription).not.toBeNull();
  });

  test("a reconnected feed tells every subscriber to resync, and close ends them", async () => {
    const s = setup(new Map());
    const a = s.inbox(alice);
    const b = s.inbox(bob);
    s.feed().resync();
    expect(a.messages).toEqual([{ kind: "resync" }]);
    expect(b.messages).toEqual([{ kind: "resync" }]);
    await s.hub.close();
    expect(a.messages).toHaveLength(2);
    expect(s.inbox(alice).subscription).not.toBeNull();
  });

  test("a closed subscription hears nothing more", async () => {
    const s = setup(new Map([[projectA, new Set([alice.userId])]]));
    const a = s.inbox(alice);
    a.subscription?.close();
    s.feed().change({ projectId: projectA, issueId: issue });
    await s.settle();
    expect(a.messages).toEqual([]);
  });
});

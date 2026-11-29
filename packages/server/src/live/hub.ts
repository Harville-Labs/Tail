import type { ProjectId, UserActor, UserId } from '@tail/domain';
import type { InboxChange, LiveChange } from '../services/live.ts';

/**
 * `inbox`: the subscriber's own inbox changed. `resync`: changes may have been missed, so a page
 * should reload everything it shows.
 */
export type LiveMessage =
  | { kind: 'change'; change: LiveChange }
  | { kind: 'inbox' }
  | { kind: 'resync' };

export type LiveFeedHandlers = {
  change(change: LiveChange): void;
  inbox(change: InboxChange): void;
  resync(): void;
};
export type LiveFeed = { close(): Promise<void> };

export type LiveSubscriber = { send(message: LiveMessage): void; end(): void };

export type LiveHubOptions = {
  listen(handlers: LiveFeedHandlers): Promise<LiveFeed>;
  canWatch(actor: UserActor, projectId: ProjectId): Promise<boolean>;
  maxPerUser?: number;
  accessTtlMs?: number;
  now?: () => number;
  onError?: (error: unknown) => void;
};

export type LiveHub = {
  /** Resolves once the feed is listening; rejects when it could not start. */
  ready: Promise<void>;
  /** Adds a subscriber, or returns null when the user already has `maxPerUser` of them. */
  subscribe(actor: UserActor, subscriber: LiveSubscriber): { close(): void } | null;
  /** Ends every subscriber and stops listening. */
  close(): Promise<void>;
};

/** Open live connections one user may hold on one web replica, across their tabs and devices. */
export const MAX_LIVE_PER_USER = 8;
/** How long a project access answer is reused, so a removed member stops hearing within it. */
export const LIVE_ACCESS_TTL_MS = 30_000;

type Entry = { actor: UserActor; subscriber: LiveSubscriber };
type Access = { allowed: Promise<boolean>; at: number };

/**
 * Fans the change feed out to subscribers. Each change goes only to users who may read the
 * changed issue's project, checked through the live service and cached per user and project.
 * An inbox change goes only to the user whose inbox it is.
 */
export function createLiveHub(options: LiveHubOptions): LiveHub {
  const maxPerUser = options.maxPerUser ?? MAX_LIVE_PER_USER;
  const ttl = options.accessTtlMs ?? LIVE_ACCESS_TTL_MS;
  const now = options.now ?? Date.now;
  const onError = options.onError ?? (() => {});
  const entries = new Set<Entry>();
  const access = new Map<string, Access>();

  function allowed(actor: UserActor, projectId: ProjectId): Promise<boolean> {
    const key = `${actor.userId} ${projectId}`;
    const cached = access.get(key);
    if (cached && now() - cached.at < ttl) return cached.allowed;
    const answer = options.canWatch(actor, projectId).catch((error: unknown) => {
      access.delete(key);
      onError(error);
      return false;
    });
    access.set(key, { allowed: answer, at: now() });
    return answer;
  }

  function deliver(entry: Entry, message: LiveMessage) {
    try {
      entry.subscriber.send(message);
    } catch (error) {
      onError(error);
    }
  }

  const feed = options.listen({
    change(change) {
      for (const entry of entries) {
        void allowed(entry.actor, change.projectId).then((ok) => {
          if (ok && entries.has(entry)) deliver(entry, { kind: 'change', change });
        });
      }
    },
    inbox(change) {
      for (const entry of entries) {
        if (entry.actor.userId === change.userId) deliver(entry, { kind: 'inbox' });
      }
    },
    resync() {
      access.clear();
      for (const entry of entries) deliver(entry, { kind: 'resync' });
    },
  });

  const ready = feed.then(() => undefined);
  ready.catch(onError);

  const countFor = (userId: UserId) =>
    [...entries].filter((entry) => entry.actor.userId === userId).length;

  return {
    ready,
    subscribe(actor, subscriber) {
      if (countFor(actor.userId) >= maxPerUser) return null;
      const entry = { actor, subscriber };
      entries.add(entry);
      return { close: () => void entries.delete(entry) };
    },
    async close() {
      const ending = [...entries];
      entries.clear();
      for (const entry of ending) entry.subscriber.end();
      await (await feed.catch(() => null))?.close();
    },
  };
}

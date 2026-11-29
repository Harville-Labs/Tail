import { type IssueProvider, ProviderError } from '../../providers/types.ts';
import { type FakeProvider, fakeProvider } from '../fake-provider.ts';
import type { Random } from './rng.ts';

/** Thrown where the worker process dies: nothing after it in the job runs. */
export class WorkerCrash extends Error {
  override name = 'WorkerCrash';
}

export type Faults = {
  /** Every call fails as if the provider could not be reached. */
  down: boolean;
  /** Chance that a call fails with HTTP 502. */
  errorRate: number;
  /** How many more calls are refused with a rate limit. */
  rateLimitedCalls: number;
  /** Chance that the worker dies just before or just after a write reaches the provider. */
  crashRate: number;
  /** Chance that someone edits the same issue on the provider just before Tail's write lands. */
  interleaveRate: number;
};

export type WebhookDelivery = { issue: string; comment?: string; pull_request?: string };

export const HEALTHY: Faults = {
  down: false,
  errorRate: 0,
  rateLimitedCalls: 0,
  crashRate: 0,
  interleaveRate: 0,
};

const WRITES = new Set(['createIssue', 'updateIssue', 'createComment', 'updateComment']);
const PASSTHROUGH = new Set([
  'kind',
  'closingSyntax',
  'verifyWebhook',
  'parseWebhook',
  'relationSupport',
]);

/**
 * The fake provider behind a fault switchboard. Every write it accepts also queues the webhook
 * the real provider would send, so echo suppression is exercised too.
 */
export function chaosProvider(random: Random) {
  const fake: FakeProvider = fakeProvider({ pageSize: 3 });
  const interleaved: string[] = [];
  const faults: Faults = { ...HEALTHY };
  const webhooks: WebhookDelivery[] = [];
  const calls = { total: 0, refused: 0 };

  function gate(method: string) {
    calls.total += 1;
    if (faults.down) {
      calls.refused += 1;
      throw new ProviderError('unavailable', `Fake provider is down (${method}).`);
    }
    if (faults.rateLimitedCalls > 0) {
      faults.rateLimitedCalls -= 1;
      calls.refused += 1;
      throw new ProviderError('rate_limited', 'Fake provider rate limit reached.', {
        retryAfter: new Date(Date.now() + random.int(20, 120)),
      });
    }
    if (random.chance(faults.errorRate)) {
      calls.refused += 1;
      throw new ProviderError('unavailable', `Fake provider returned HTTP 502 (${method}).`);
    }
  }

  function announce(method: string, result: unknown) {
    const item = result as { externalId: string; issueExternalId?: string };
    if (method === 'createComment' || method === 'updateComment') {
      webhooks.push({ issue: item.issueExternalId ?? '', comment: item.externalId });
    } else {
      webhooks.push({ issue: item.externalId });
    }
  }

  function interleave(name: string, args: unknown[]) {
    if (name !== 'updateIssue' || !random.chance(faults.interleaveRate)) return;
    const { externalId } = args[0] as { externalId: string };
    if (!fake.issues.has(externalId)) return;
    const title = `interleaved-${interleaved.length + 1}`;
    fake.edit(externalId, random.chance(0.5) ? { title } : { body: title });
    interleaved.push(externalId);
    webhooks.push({ issue: externalId });
  }

  const target = fake.provider as unknown as Record<string, unknown>;
  const wrapped: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(target)) {
    if (PASSTHROUGH.has(name) || typeof value !== 'function') {
      wrapped[name] = value;
      continue;
    }
    const method = value as (...args: unknown[]) => unknown;
    if (name === 'listPullRequestsUpdatedSince') {
      wrapped[name] = async function* (...args: unknown[]) {
        gate(name);
        for await (const item of method(...args) as AsyncIterable<unknown>) {
          if (random.chance(faults.errorRate / 4)) gate(name);
          yield item;
        }
      };
      continue;
    }
    wrapped[name] = async (...args: unknown[]) => {
      gate(name);
      if (!WRITES.has(name)) return method(...args);
      if (random.chance(faults.crashRate / 2)) throw new WorkerCrash(`Crashed before ${name}.`);
      interleave(name, args);
      const result = await method(...args);
      announce(name, result);
      if (random.chance(faults.crashRate / 2)) throw new WorkerCrash(`Crashed after ${name}.`);
      return result;
    };
  }

  return {
    provider: wrapped as unknown as IssueProvider,
    fake,
    faults,
    webhooks,
    calls,
    interleaved,
    heal() {
      Object.assign(faults, HEALTHY);
    },
  };
}

export type ChaosProvider = ReturnType<typeof chaosProvider>;

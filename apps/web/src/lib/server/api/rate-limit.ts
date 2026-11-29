export type BucketPolicy = { capacity: number; refillPerSecond: number };

type Bucket = { tokens: number; at: number };

/**
 * In-process token buckets, one per key. Each replica keeps its own, so with N replicas a
 * client gets up to N times the limit.
 */
export class TokenBuckets {
  readonly #buckets = new Map<string, Bucket>();

  constructor(
    readonly policy: BucketPolicy,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 50_000,
  ) {}

  /** Takes one token for `key`. Returns 0 when allowed, or the seconds until a token is free. */
  take(key: string): number {
    const now = this.now();
    const { capacity, refillPerSecond } = this.policy;
    const bucket = this.#buckets.get(key);
    const tokens = bucket
      ? Math.min(capacity, bucket.tokens + ((now - bucket.at) / 1000) * refillPerSecond)
      : capacity;
    if (tokens < 1) {
      this.#buckets.set(key, { tokens, at: now });
      return Math.ceil((1 - tokens) / refillPerSecond);
    }
    if (!bucket && this.#buckets.size >= this.maxKeys) this.#sweep(now);
    this.#buckets.set(key, { tokens: tokens - 1, at: now });
    return 0;
  }

  get size(): number {
    return this.#buckets.size;
  }

  /** Forgets refilled buckets, which act like no bucket, then the oldest if still full. */
  #sweep(now: number): void {
    const { capacity, refillPerSecond } = this.policy;
    for (const [key, bucket] of this.#buckets) {
      if (bucket.tokens + ((now - bucket.at) / 1000) * refillPerSecond >= capacity) {
        this.#buckets.delete(key);
      }
    }
    const oldest = this.#buckets.keys().next();
    if (this.#buckets.size >= this.maxKeys && !oldest.done) this.#buckets.delete(oldest.value);
  }
}

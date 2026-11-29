/** Inclusive byte offsets, as in an HTTP `Range: bytes=start-end` header. */
export type ByteRange = { start: number; end: number };

/**
 * Where attachment bytes live. Postgres keeps the metadata; a store keeps only opaque keys,
 * never user filenames. Every method is safe to retry.
 */
export interface BlobStore {
  readonly driver: 'filesystem' | 's3';
  /** Writes the stream under `key` and returns the bytes written. A failed write leaves nothing behind. */
  put(
    key: string,
    body: ReadableStream<Uint8Array>,
    options: { contentType: string },
  ): Promise<number>;
  /** The object's bytes, or the requested range of them; null when the key does not exist. */
  get(key: string, range?: ByteRange): Promise<ReadableStream<Uint8Array> | null>;
  /** Removes the object. Deleting a missing key succeeds. */
  delete(key: string): Promise<void>;
}

const KEY = /^[0-9a-f]{32}$/;

export function assertKey(key: string): void {
  if (!KEY.test(key)) throw new Error(`Blob keys are 32 lowercase hex characters; got "${key}".`);
}

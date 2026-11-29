/** Inclusive byte offsets, as in an HTTP `Range: bytes=start-end` header. */
export type ByteRange = { start: number; end: number };

/** One stored object, as a listing reports it. */
export type BlobEntry = { key: string; modifiedAt: Date };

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
  /**
   * Up to `limit` stored objects whose keys sort after `after`, in key order. Fewer than `limit`
   * means the listing reached the end. S3 may report objects Tail did not write.
   */
  list(options: { after: string; limit: number }): Promise<BlobEntry[]>;
}

const KEY = /^[0-9a-f]{32}$/;

export function isKey(key: string): boolean {
  return KEY.test(key);
}

export function assertKey(key: string): void {
  if (!isKey(key)) throw new Error(`Blob keys are 32 lowercase hex characters; got "${key}".`);
}

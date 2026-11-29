import { afterAll, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getConfig } from '../config.ts';
import { filesystemBlobStore } from './filesystem.ts';
import { s3BlobStore } from './s3.ts';
import type { BlobStore } from './types.ts';

const root = await mkdtemp(join(tmpdir(), 'tail-blobs-'));
afterAll(() => rm(root, { recursive: true, force: true }));

const s3Endpoint = getConfig().testS3Endpoint;
if (!s3Endpoint) {
  console.warn(
    'Skipping S3 driver tests: TEST_S3_ENDPOINT is not set. scripts/check.sh starts SeaweedFS and sets it.',
  );
}

/** The bucket and keys the development compose file gives SeaweedFS. */
const testBucket = {
  region: 'us-east-1',
  bucket: 'tail-test',
  credentials: { accessKeyId: 'tail', secretAccessKey: 'tail-test-secret' },
  forcePathStyle: true,
};

const drivers: [string, BlobStore | null][] = [
  ['filesystem', filesystemBlobStore(root)],
  ['s3', s3Endpoint ? s3BlobStore({ endpoint: s3Endpoint, ...testBucket }) : null],
];

const newKey = () => randomBytes(16).toString('hex');

function streamOf(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

async function bytes(stream: ReadableStream<Uint8Array> | null): Promise<Buffer> {
  if (!stream) throw new Error('expected an object');
  return Buffer.from(await new Response(stream).arrayBuffer());
}

for (const [name, store] of drivers) {
  describe.skipIf(!store)(`${name} blob store`, () => {
    const blobs = () => store as BlobStore;

    test('an object written in chunks reads back whole and by range', async () => {
      const key = newKey();
      const data = randomBytes(6 * 1024 * 1024 + 17);
      const size = await blobs().put(key, streamOf(data.subarray(0, 1000), data.subarray(1000)), {
        contentType: 'application/octet-stream',
      });
      expect(size).toBe(data.length);
      expect((await bytes(await blobs().get(key))).equals(data)).toBe(true);
      const tail = await bytes(
        await blobs().get(key, { start: data.length - 10, end: data.length - 1 }),
      );
      expect(tail.equals(data.subarray(data.length - 10))).toBe(true);
      const middle = await bytes(await blobs().get(key, { start: 5, end: 9 }));
      expect(middle.equals(data.subarray(5, 10))).toBe(true);
    });

    test('a missing key reads as null and deletes without error, twice', async () => {
      const key = newKey();
      expect(await blobs().get(key)).toBeNull();
      await blobs().put(key, streamOf(Buffer.from('hello')), { contentType: 'text/plain' });
      await blobs().delete(key);
      await blobs().delete(key);
      expect(await blobs().get(key)).toBeNull();
    });

    test('a write whose stream fails leaves no object behind', async () => {
      const key = newKey();
      const failing = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(randomBytes(1024));
          controller.error(new Error('upload cut off'));
        },
      });
      await expect(blobs().put(key, failing, { contentType: 'image/png' })).rejects.toThrow();
      expect(await blobs().get(key)).toBeNull();
    });

    test('list returns keys after a cursor in key order, a page at a time', async () => {
      const prefix = randomBytes(12).toString('hex');
      const keys = ['00000001', '00000002', '00000003'].map((suffix) => prefix + suffix);
      for (const key of keys.toReversed()) {
        await blobs().put(key, streamOf(Buffer.from(key)), { contentType: 'text/plain' });
      }
      const first = await blobs().list({ after: `${prefix}00000000`, limit: 2 });
      expect(first.map((entry) => entry.key)).toEqual(keys.slice(0, 2));
      expect(Math.abs((first[0]?.modifiedAt.getTime() ?? 0) - Date.now())).toBeLessThan(60_000);
      const next = await blobs().list({ after: keys[1] ?? '', limit: 2 });
      expect(next[0]?.key).toBe(keys[2]);
      for (const key of keys) await blobs().delete(key);
    });

    test('keys that are not 32 hex characters are refused before touching storage', async () => {
      await expect(blobs().get('../../etc/passwd')).rejects.toThrow('32 lowercase hex');
      await expect(blobs().delete('A'.repeat(32))).rejects.toThrow('32 lowercase hex');
    });
  });
}

test('the filesystem store leaves no partial files after a failed write', async () => {
  const dirs = await readdir(root, { recursive: true });
  expect(dirs.filter((entry) => entry.endsWith('.partial'))).toEqual([]);
});

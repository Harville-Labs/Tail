import { describe, expect, test } from 'bun:test';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { sweepOrphanBlobs } from './sweep.ts';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
  'hex',
);
const DAY = 24 * 60 * 60 * 1000;
const later = () => new Date(Date.now() + 2 * DAY);
const earlier = () => new Date(Date.now() - DAY);
const key = (digit: string) => digit.repeat(32);

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

/** Empties the store the test database shares across this file's tests, then adds orphans. */
async function orphans({ blobs }: TestDb, digits: string[]) {
  for (const entry of await blobs.list({ after: '', limit: 100 })) await blobs.delete(entry.key);
  for (const digit of digits) {
    await blobs.put(key(digit), streamOf(PNG), { contentType: 'image/png' });
  }
}

async function stored({ blobs }: TestDb): Promise<string[]> {
  return (await blobs.list({ after: '', limit: 100 })).map((entry) => entry.key);
}

describe.skipIf(!testDatabaseUrl)('sweepOrphanBlobs', () => {
  const t = useTestDatabase();

  test('deletes day-old objects no attachment names and keeps the ones a row names', async () => {
    const env = t();
    await orphans(env, ['1', '2']);
    const owner = await createUser(env.db, { name: 'Owner' });
    const project = await env.services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    const upload = await env.services.attachments.upload(owner, project.id, {
      filename: 'kept.png',
      body: streamOf(PNG),
    });
    await env.services.issues.create(owner, project.id, { title: 'x', body: upload.markdown });

    const options = { start: key('0'), maxKeys: 100 };
    expect(await sweepOrphanBlobs(env.db, env.blobs, { ...options, cutoff: earlier() })).toBe(0);
    expect(await sweepOrphanBlobs(env.db, env.blobs, { ...options, cutoff: later() })).toBe(2);
    expect(await stored(env)).toHaveLength(1);
    await env.services.attachments.open(owner, upload.id);
  });

  test('reads at most maxKeys per run and the next run picks up where a later start lands', async () => {
    const env = t();
    await orphans(env, ['1', '2', '3']);
    const sweep = (start: string) =>
      sweepOrphanBlobs(env.db, env.blobs, { cutoff: later(), start, maxKeys: 2 });

    expect(await sweep(key('0'))).toBe(2);
    expect(await stored(env)).toEqual([key('3')]);
    expect(await sweep(key('2'))).toBe(1);
    expect(await stored(env)).toEqual([]);
  });

  test('a start past the last key wraps around to the beginning once', async () => {
    const env = t();
    await orphans(env, ['1', '2']);
    expect(
      await sweepOrphanBlobs(env.db, env.blobs, { cutoff: later(), start: key('f'), maxKeys: 100 }),
    ).toBe(2);
    expect(await stored(env)).toEqual([]);
  });
});

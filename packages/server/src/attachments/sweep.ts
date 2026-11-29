import { inArray } from 'drizzle-orm';
import type { BlobEntry, BlobStore } from '../blobs/index.ts';
import { isKey } from '../blobs/types.ts';
import type { Executor } from '../db/client.ts';
import { attachments } from '../db/schema/index.ts';

const PAGE = 200;

/**
 * Deletes stored objects older than `cutoff` that no attachment row names, left when a crash
 * came between storing an upload and inserting its row. Reads at most `maxKeys` keys, starting
 * after `start` and wrapping around once, so each run is bounded and a random start covers the
 * whole store over many runs. Returns how many objects it deleted.
 */
export async function sweepOrphanBlobs(
  db: Executor,
  blobs: BlobStore,
  options: { cutoff: Date; start: string; maxKeys: number },
): Promise<number> {
  const { cutoff, start, maxKeys } = options;
  let after = start;
  let wrapped = false;
  let read = 0;
  let removed = 0;
  while (read < maxKeys) {
    const limit = Math.min(PAGE, maxKeys - read);
    const page = await blobs.list({ after, limit });
    const lap = wrapped ? page.filter((entry) => entry.key <= start) : page;
    read += lap.length;
    removed += await deleteOrphans(db, blobs, lap, cutoff);
    if (wrapped && lap.length < page.length) return removed;
    const last = page.at(-1);
    if (last && page.length === limit) {
      after = last.key;
    } else if (wrapped) {
      return removed;
    } else {
      wrapped = true;
      after = '';
    }
  }
  return removed;
}

async function deleteOrphans(
  db: Executor,
  blobs: BlobStore,
  entries: BlobEntry[],
  cutoff: Date,
): Promise<number> {
  const old = entries.filter((entry) => isKey(entry.key) && entry.modifiedAt < cutoff);
  if (old.length === 0) return 0;
  const named = await db
    .select({ storageKey: attachments.storageKey })
    .from(attachments)
    .where(
      inArray(
        attachments.storageKey,
        old.map((entry) => entry.key),
      ),
    );
  const kept = new Set(named.map((row) => row.storageKey));
  const orphans = old.filter((entry) => !kept.has(entry.key));
  for (const entry of orphans) await blobs.delete(entry.key);
  return orphans.length;
}

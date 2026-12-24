import { randomBytes } from "node:crypto";
import { type FileHandle, mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { assertKey, type BlobEntry, type BlobStore, type ByteRange, isKey } from "./types.ts";

const READ_CHUNK = 64 * 1024;

/** Stores each object as a file under `root`, fanned out by the key's first two characters. */
export function filesystemBlobStore(root: string): BlobStore {
  const pathOf = (key: string) => {
    assertKey(key);
    return join(root, key.slice(0, 2), key);
  };

  return {
    driver: "filesystem",

    async put(key, body) {
      const path = pathOf(key);
      await mkdir(join(root, key.slice(0, 2)), { recursive: true });
      const partial = `${path}.${randomBytes(4).toString("hex")}.partial`;
      const file = await open(partial, "wx");
      try {
        const size = await writeAndClose(file, body);
        await rename(partial, path);
        return size;
      } catch (caught) {
        await rm(partial, { force: true });
        throw caught;
      }
    },

    async get(key, range) {
      const path = pathOf(key);
      let size: number;
      try {
        size = (await stat(path)).size;
      } catch (caught) {
        if (isMissing(caught)) return null;
        throw caught;
      }
      return readStream(path, range ?? { start: 0, end: size - 1 });
    },

    async delete(key) {
      await rm(pathOf(key), { force: true });
    },

    async list({ after, limit }) {
      const entries: BlobEntry[] = [];
      const fanOut = (await names(root)).filter((dir) => /^[0-9a-f]{2}$/.test(dir));
      for (const dir of fanOut.sort()) {
        if (dir < after.slice(0, 2)) continue;
        const keys = (await names(join(root, dir))).filter((key) => isKey(key) && key > after);
        for (const key of keys.sort()) {
          const modified = await stat(join(root, dir, key)).catch((caught) => {
            if (isMissing(caught)) return null;
            throw caught;
          });
          if (modified) entries.push({ key, modifiedAt: modified.mtime });
          if (entries.length >= limit) return entries;
        }
      }
      return entries;
    },
  };
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (caught) {
    if (isMissing(caught)) return [];
    throw caught;
  }
}

/** Opens the file on the first read, so a response nobody reads never holds a descriptor. */
function readStream(path: string, range: ByteRange): ReadableStream<Uint8Array> {
  let file: FileHandle | undefined;
  let position = range.start;
  const finish = async () => {
    await file?.close();
    file = undefined;
  };
  return new ReadableStream({
    async pull(controller) {
      file ??= await open(path, "r");
      const length = Math.min(READ_CHUNK, range.end + 1 - position);
      const { bytesRead, buffer } =
        length > 0
          ? await file.read(new Uint8Array(length), 0, length, position)
          : { bytesRead: 0, buffer: new Uint8Array() };
      if (bytesRead === 0) {
        await finish();
        controller.close();
        return;
      }
      position += bytesRead;
      controller.enqueue(buffer.subarray(0, bytesRead));
      if (position > range.end) {
        await finish();
        controller.close();
      }
    },
    cancel: finish,
  });
}

function isMissing(caught: unknown): boolean {
  return caught instanceof Error && "code" in caught && caught.code === "ENOENT";
}

async function writeAndClose(file: FileHandle, body: ReadableStream<Uint8Array>): Promise<number> {
  let size = 0;
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return size;
      await file.write(value);
      size += value.byteLength;
    }
  } finally {
    await file.close();
  }
}

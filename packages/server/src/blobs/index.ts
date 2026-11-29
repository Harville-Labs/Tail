import type { StorageConfig } from '../config.ts';
import { filesystemBlobStore } from './filesystem.ts';
import { s3BlobStore } from './s3.ts';
import type { BlobStore } from './types.ts';

export { filesystemBlobStore } from './filesystem.ts';
export { s3BlobStore } from './s3.ts';
export type { BlobEntry, BlobStore, ByteRange } from './types.ts';

export function createBlobStore(config: StorageConfig): BlobStore {
  return config.driver === 's3' ? s3BlobStore(config) : filesystemBlobStore(config.path);
}

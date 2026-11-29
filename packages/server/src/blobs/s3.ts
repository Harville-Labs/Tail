import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import type { S3Config } from '../config.ts';
import { assertKey, type BlobEntry, type BlobStore } from './types.ts';

/** Stores objects in any S3-compatible bucket. Uploads of unknown length go up in multipart chunks. */
export function s3BlobStore(config: S3Config): BlobStore {
  const client = new S3Client({
    region: config.region,
    ...(config.endpoint && { endpoint: config.endpoint }),
    ...(config.credentials && { credentials: config.credentials }),
    forcePathStyle: config.forcePathStyle,
    // Garage, SeaweedFS, R2, and older MinIO reject the SDK's default CRC32 trailers.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const Bucket = config.bucket;

  return {
    driver: 's3',

    async put(key, body, { contentType }) {
      assertKey(key);
      let size = 0;
      const counted = body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            size += chunk.byteLength;
            controller.enqueue(chunk);
          },
        }),
      );
      await new Upload({
        client,
        params: { Bucket, Key: key, Body: counted, ContentType: contentType },
        leavePartsOnError: false,
      }).done();
      return size;
    },

    async get(key, range) {
      assertKey(key);
      try {
        const object = await client.send(
          new GetObjectCommand({
            Bucket,
            Key: key,
            ...(range && { Range: `bytes=${range.start}-${range.end}` }),
          }),
        );
        return object.Body
          ? (object.Body.transformToWebStream() as ReadableStream<Uint8Array>)
          : null;
      } catch (caught) {
        if (caught instanceof NoSuchKey) return null;
        throw caught;
      }
    },

    async delete(key) {
      assertKey(key);
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },

    async list({ after, limit }) {
      const page = await client.send(
        new ListObjectsV2Command({ Bucket, MaxKeys: limit, ...(after && { StartAfter: after }) }),
      );
      const entries: BlobEntry[] = [];
      for (const { Key, LastModified } of page.Contents ?? []) {
        if (Key && LastModified) entries.push({ key: Key, modifiedAt: LastModified });
      }
      return entries;
    },
  };
}

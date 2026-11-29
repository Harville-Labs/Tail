# 0005. Attachments live in a blob store: a volume or an S3-compatible bucket

- Status: Accepted
- Date: 2026-11-29

## Context

Issues and comments need screenshots, GIFs, screen recordings, logs, and other files ([#24](https://github.com/Harville-Labs/Tail/issues/24)). [ADR 0001](0001-stack-and-layout.md) made Postgres the only stateful dependency. A 25 MiB recording in a `bytea` column bloats backups, WAL, and replication, and Postgres can't stream a byte range for a video seek. Operators run Tail on one host with Compose or on Kubernetes; some already run an object store and some never will.

## Decision

Postgres keeps attachment metadata in an `attachments` table. The bytes go to a `BlobStore` (`packages/server/src/blobs/`) with two drivers, chosen by `STORAGE_DRIVER`:

- **`filesystem`** (the default): files under `STORAGE_PATH` on a volume. Compose mounts a named volume into web and worker; Helm mounts a PersistentVolumeClaim.
- **`s3`**: any S3-compatible bucket through the official `@aws-sdk/client-s3`, with `@aws-sdk/lib-storage` for multipart uploads of unknown length.

The store sees only random 32-hex-character keys. Every fetch goes through `/attachments/<id>/<name>` in Tail, which checks `issue.read` on the attachment's project, so the bucket stays private and never needs to be reachable from browsers. There are no presigned URLs: they would skip the permission check for their lifetime and need the bucket's endpoint to be public.

Uploads stream through a byte counter that fails the write once it passes `ATTACHMENT_MAX_BYTES`. The type comes from the first bytes (`file-type`), checked against an allow-list. Only images and video serve inline; everything else, SVG included, serves as a download, always with `X-Content-Type-Options: nosniff` and a sandboxing CSP.

An upload is pending until a saved issue body or comment by the same user links to it. A pg-boss job, `attachments.cleanup`, deletes pending uploads after 24 hours and the files of deleted issues, blob first and row second, so it converges when run twice.

## Alternatives considered

- **Bytes in Postgres** (`bytea` or large objects): keeps one stateful service, but makes the database and its backups grow with every recording, and gives no cheap range reads.
- **S3 only**: one code path, but a single-host install would have to run an object store just for screenshots. MinIO, the usual answer, stopped publishing its community images and binaries in 2025 and its repository is in maintenance, so we would be pointing people at Garage or SeaweedFS anyway.
- **`aws4fetch` or Bun's built-in S3 client instead of the AWS SDK**: both are far smaller. `aws4fetch` only signs requests, so streaming an upload of unknown length would mean hand-writing S3 multipart upload. Bun's client is not available when the web app runs under Node (`vite dev`). The SDK costs about 18 MB in `node_modules` and runs on both.
- **Presigned URLs for downloads**: offloads bandwidth, but a URL keeps working after access is revoked and needs a public bucket endpoint.

## Consequences

- Operators back up two things now: Postgres and the attachment volume or bucket. A restore of one without the other leaves broken links or orphaned files.
- With the filesystem driver on a ReadWriteOnce volume, Helm runs one web replica, schedules the worker on the same node, and uses the `Recreate` strategy. The chart refuses `web.replicas > 1` unless the volume is ReadWriteMany; more replicas want S3.
- The S3 driver turns off the SDK's default CRC32 checksums (`WHEN_REQUIRED`), which Garage, SeaweedFS, R2, and older MinIO reject.
- The S3 driver is tested against SeaweedFS in CI (`TEST_S3_ENDPOINT`), not against AWS itself.
- Bodies synced to GitHub or GitLab carry absolute links to Tail, rewritten at the provider boundary and rewritten back on the way in, so the merge base still matches. Readers there need a Tail account to open them.

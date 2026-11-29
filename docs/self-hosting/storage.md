# Attachment storage

People attach screenshots, GIFs, videos, and files to issues and comments. Postgres keeps their metadata; the files themselves live in one of two places, set by `STORAGE_DRIVER`. [ADR 0005](../adr/0005-attachment-blob-storage.md) explains the design.

| Driver                 | Where files go             | Good for                                                     |
| ---------------------- | -------------------------- | ------------------------------------------------------------ |
| `filesystem` (default) | `STORAGE_PATH` on a volume | One host with Compose, or one web replica on Kubernetes      |
| `s3`                   | An S3-compatible bucket    | Several web replicas, or a store you already run and back up |

Either way, files are served only through Tail at `/attachments/<id>/<name>`, which checks that the reader can see the issue. The bucket stays private.

## What can be uploaded

PNG, JPEG, GIF, WebP, AVIF, MP4, WebM, MOV, PDF, ZIP, SVG, and UTF-8 text files ending in `.txt`, `.log`, `.json`, or `.csv`. Tail decides the type from the file's first bytes, not its name or the browser's claim. Images and videos show in the page; every other file, SVG included, downloads.

Each file can be at most `ATTACHMENT_MAX_BYTES` (default 25 MiB). The limit is checked while the upload streams, so an oversized file never fills the disk.

An upload becomes an attachment once the issue or comment that links to it is saved. Uploads nothing links to within 24 hours are deleted by the worker, which also deletes the files of deleted issues. Each hourly run also checks up to 2,000 stored files, from a random starting point, and deletes any over a day old with no attachment behind it, such as a file left when Tail stopped between storing an upload and recording it. Keep the worker running, and don't keep other files in the attachment directory or bucket.

## Filesystem

Compose mounts the named volume `attachments` at `/data/attachments` in the web and worker containers. Nothing to set.

With Helm, the chart creates a PersistentVolumeClaim (`storage.filesystem.size`, default 10Gi) and mounts it in the web and worker pods. A ReadWriteOnce volume can be mounted by one node, so the chart:

- runs the worker on the web pod's node,
- replaces pods with the `Recreate` strategy, so an upgrade has a short outage,
- refuses `web.replicas` above 1, and `web.autoscaling`. Set `storage.filesystem.accessMode: ReadWriteMany` on a storage class that supports it (NFS, CephFS, EFS), or use S3.

The claim is kept when you uninstall the chart. To use a claim you made, set `storage.filesystem.existingClaim`.

## S3-compatible bucket

Create a private bucket and a key that can list, read, write, and delete objects in it. Then set:

| Variable                                   | Example                      | Notes                                                                     |
| ------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------- |
| `STORAGE_DRIVER`                           | `s3`                         |                                                                           |
| `S3_BUCKET`                                | `tail`                       | Required.                                                                 |
| `S3_ENDPOINT`                              | `https://garage.example.com` | Leave unset for AWS S3.                                                   |
| `S3_REGION`                                | `us-east-1`                  | Default `us-east-1`. Garage wants its configured region, often `garage`.  |
| `S3_FORCE_PATH_STYLE`                      | `true`                       | `true` for Garage, SeaweedFS, and MinIO; `false` for AWS S3 and R2.       |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |                              | Set both, or neither to use the AWS default credential chain (IAM roles). |

Tested with SeaweedFS; it should work with any store that speaks the S3 API, including AWS S3, Cloudflare R2, Garage, and MinIO. MinIO stopped publishing community images in 2025, so for a new install Garage or SeaweedFS is the simpler choice.

With Compose, put the variables in `.env` (`.env.example` lists them). With Helm:

```yaml
storage:
  driver: s3
  s3:
    endpoint: https://garage.example.com
    region: garage
    bucket: tail
    forcePathStyle: true
    existingSecret: tail-s3 # holds S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY
```

```sh
kubectl -n tail create secret generic tail-s3 \
  --from-literal=S3_ACCESS_KEY_ID=... --from-literal=S3_SECRET_ACCESS_KEY=...
```

## Larger uploads

To raise the limit, set `ATTACHMENT_MAX_BYTES` (Helm: `storage.maxBytes`). The image's web process sizes SvelteKit's `BODY_SIZE_LIMIT` from it, with room for a file sent base64-encoded over MCP. A reverse proxy in front of Tail has its own body limit (`client_max_body_size` in nginx, 1 MiB by default), which must be at least as large.

## Back up

Back up the attachment volume or bucket together with the database. A database restored without its files shows broken attachment links; files restored without their rows are never served, and the worker deletes them once they are a day old.

```sh
docker run --rm -v tail_attachments:/data -v "$PWD":/backup alpine \
  tar czf /backup/attachments-$(date +%F).tgz -C /data .
```

For a bucket, use the store's own replication or versioning.

## Switching drivers

Tail does not move files between drivers. To switch, copy every object under its key: the filesystem driver keeps the object with key `ab12...` at `STORAGE_PATH/ab/ab12...`, and the S3 driver keeps it at the bucket root under the same key. Then change the settings and restart web and worker.

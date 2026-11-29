import { describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.ts';
import { attachments } from '../db/schema/index.ts';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '../testing.ts';
import { attachmentService } from './attachments.ts';
import {
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  PayloadTooLargeError,
} from './errors.ts';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
  'hex',
);

function streamOf(bytes: Uint8Array, chunk = 1024): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + chunk));
      offset += chunk;
    },
  });
}

const read = async (stream: ReadableStream<Uint8Array>) =>
  Buffer.from(await new Response(stream).arrayBuffer());

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const member = await createUser(db, { name: 'Member' });
  const viewer = await createUser(db, { name: 'Viewer' });
  const outsider = await createUser(db, { name: 'Outsider' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
  await services.memberships.add(owner, project.id, { email: viewer.email, role: 'viewer' });
  await services.projects.create(outsider, { key: 'OTHER', name: 'Other' });
  return { owner, member, viewer, outsider, project };
}

describe.skipIf(!testDatabaseUrl)('attachments', () => {
  const t = useTestDatabase();

  test('an upload is private to its uploader until a saved body links to it', async () => {
    const { services } = t();
    const { owner, member, viewer, outsider, project } = await setup(t());
    const png = await services.attachments.upload(member, project.id, {
      filename: 'shot.png',
      body: streamOf(PNG, 7),
    });
    expect([png.kind, png.contentType, png.sizeBytes, png.issueId]).toEqual([
      'image',
      'image/png',
      PNG.length,
      null,
    ]);
    expect(png.markdown).toBe(`![shot.png](/attachments/${png.id}/shot.png)`);
    expect(
      (await read(await (await services.attachments.open(member, png.id)).read())).equals(PNG),
    ).toBe(true);
    await expect(services.attachments.open(owner, png.id)).rejects.toThrow(NotFoundError);

    const issue = await services.issues.create(member, project.id, {
      title: 'Broken layout',
      body: `Look:\n\n${png.markdown}`,
    });
    const opened = await services.attachments.open(viewer, png.id);
    expect(opened.attachment.issueId).toBe(issue.id);
    expect((await read(await opened.read({ start: 0, end: 7 }))).equals(PNG.subarray(0, 8))).toBe(
      true,
    );
    await expect(services.attachments.open(outsider, png.id)).rejects.toThrow(NotFoundError);
    await expect(services.attachments.open(viewer, 'not-a-uuid')).rejects.toThrow(NotFoundError);
    expect((await services.attachments.list(viewer, issue.id)).map((a) => a.id)).toEqual([png.id]);
    await expect(services.attachments.list(outsider, issue.id)).rejects.toThrow(NotFoundError);
  });

  test('a body cannot claim somebody else’s pending upload', async () => {
    const { services } = t();
    const { owner, member, project } = await setup(t());
    const mine = await services.attachments.upload(member, project.id, {
      filename: 'a.png',
      body: streamOf(PNG),
    });
    const issue = await services.issues.create(owner, project.id, {
      title: 'x',
      body: mine.markdown,
    });
    expect(await services.attachments.list(owner, issue.id)).toEqual([]);
    await services.issues.update(member, issue.id, { version: issue.version, title: 'y' });
    const comment = await services.comments.create(member, issue.id, {
      body: `see ${mine.markdown}`,
    });
    const [listed] = await services.attachments.list(owner, issue.id);
    expect([listed?.id, listed?.commentId]).toEqual([mine.id, comment.id]);
  });

  test('a description edit attaches what it links to', async () => {
    const { services } = t();
    const { owner, project } = await setup(t());
    const issue = await services.issues.create(owner, project.id, { title: 'x' });
    const log = await services.attachments.upload(owner, project.id, {
      filename: 'server.log',
      body: streamOf(Buffer.from('boot ok\npanic: nil map\n')),
    });
    expect([log.kind, log.markdown]).toEqual([
      'file',
      `[server.log](/attachments/${log.id}/server.log)`,
    ]);
    await services.issues.update(owner, issue.id, { version: issue.version, body: log.markdown });
    expect((await services.attachments.list(owner, issue.id)).map((a) => a.id)).toEqual([log.id]);
  });

  test('viewers may not upload, and files off the allow-list are refused', async () => {
    const { services } = t();
    const { viewer, member, outsider, project } = await setup(t());
    const upload = (actor: typeof viewer, filename: string, bytes: Uint8Array) =>
      services.attachments.upload(actor, project.id, { filename, body: streamOf(bytes) });
    await expect(upload(viewer, 'a.png', PNG)).rejects.toThrow(ForbiddenError);
    await expect(upload(outsider, 'a.png', PNG)).rejects.toThrow(NotFoundError);
    await expect(
      upload(member, 'page.html', Buffer.from('<html><script></script>')),
    ).rejects.toThrow(InvalidInputError);
    await expect(upload(member, 'empty.txt', new Uint8Array())).rejects.toThrow(
      'The file is empty',
    );
    await expect(
      services.attachments.upload({ ...member, scopes: ['read'] }, project.id, {
        filename: 'a.png',
        body: streamOf(PNG),
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  test('a file over the cap is refused while streaming and leaves no blob or row', async () => {
    const env = t();
    const { member, project } = await setup(env);
    const small = attachmentService({
      ...env,
      config: loadConfig({ ATTACHMENT_MAX_BYTES: '2048' }),
    });
    const big = Buffer.from('x'.repeat(4000));
    await expect(
      small.upload(member, project.id, { filename: 'big.txt', body: streamOf(big, 512) }),
    ).rejects.toThrow(PayloadTooLargeError);
    await expect(
      small.upload(member, project.id, {
        filename: 'a.png',
        body: streamOf(PNG),
        declaredSize: 4096,
      }),
    ).rejects.toThrow('at most 2 KiB');
    expect(await env.db.select().from(attachments)).toEqual([]);
  });

  test('cleanup removes day-old pending uploads and the files of deleted issues', async () => {
    const { db, services, blobs, jobs } = t();
    const { owner, project } = await setup(t());
    const fresh = await services.attachments.upload(owner, project.id, {
      filename: 'a.png',
      body: streamOf(PNG),
    });
    const stale = await services.attachments.upload(owner, project.id, {
      filename: 'b.png',
      body: streamOf(PNG),
    });
    const kept = await services.attachments.upload(owner, project.id, {
      filename: 'c.png',
      body: streamOf(PNG),
    });
    await db
      .update(attachments)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(attachments.id, stale.id));
    const issue = await services.issues.create(owner, project.id, {
      title: 'x',
      body: kept.markdown,
    });
    const [staleRow] = await db.select().from(attachments).where(eq(attachments.id, stale.id));

    expect(await services.attachments.cleanup()).toBe(1);
    expect(await blobs.get(staleRow?.storageKey ?? '')).toBeNull();
    await services.attachments.open(owner, fresh.id);

    await services.issues.remove(owner, issue.id);
    expect((await jobs.boss.findJobs('attachments.cleanup')).length).toBe(1);
    expect(await services.attachments.cleanup()).toBe(1);
    expect(await services.attachments.cleanup()).toBe(0);
    expect((await db.select().from(attachments)).map((a) => a.id)).toEqual([fresh.id]);
  });
});

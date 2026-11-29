import { describe, expect, test } from 'bun:test';
import { createUser, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { listAttachments, uploadAttachment } from './api/resources.ts';
import { Attachment, AttachmentList } from './api/schemas.ts';
import { caller, documented } from './api/testing.ts';
import { attachmentReader, chooseRange, serveAttachment } from './attachments.ts';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
  'hex',
);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.cookie)</script></svg>';

describe('chooseRange', () => {
  test('one satisfiable range is served as a part, anything odd as the whole file', () => {
    expect(chooseRange(100, null)).toEqual({ kind: 'full' });
    expect(chooseRange(100, 'bytes=0-9')).toEqual({ kind: 'partial', range: { start: 0, end: 9 } });
    expect(chooseRange(100, 'bytes=90-')).toEqual({
      kind: 'partial',
      range: { start: 90, end: 99 },
    });
    expect(chooseRange(100, 'bytes=-5')).toEqual({
      kind: 'partial',
      range: { start: 95, end: 99 },
    });
    expect(chooseRange(100, 'bytes=0-9,20-29')).toEqual({ kind: 'full' });
    expect(chooseRange(100, 'bytes=9-0')).toEqual({ kind: 'full' });
    expect(chooseRange(100, 'items=0-1')).toEqual({ kind: 'full' });
    expect(chooseRange(100, 'bytes=200-300')).toEqual({ kind: 'unsatisfiable' });
  });
});

describe.skipIf(!testDatabaseUrl)('attachment routes', () => {
  const t = useTestDatabase();
  const call = caller(() => t().services);

  async function setup() {
    const { db, services } = t();
    const owner = await createUser(db, { name: 'Owner' });
    const outsider = await createUser(db, { name: 'Outsider' });
    await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
    const { token } = await services.apiTokens.create(owner, { name: 'cli' });
    return { owner, outsider, token };
  }

  async function upload(token: string, filename: string, body: string | Uint8Array) {
    return call(uploadAttachment, {
      method: 'POST',
      token,
      path: `/api/v1/projects/TAIL/attachments?filename=${encodeURIComponent(filename)}`,
      params: { key: 'TAIL' },
      body: typeof body === 'string' ? body : Buffer.from(body).toString('latin1'),
      headers: { 'content-type': 'application/octet-stream' },
    });
  }

  test('an upload over REST is documented, linkable, and listed once a body links it', async () => {
    const { services } = t();
    const { owner, token } = await setup();
    const response = await upload(token, 'notes.txt', 'line one\nline two\n');
    expect(response.status).toBe(201);
    const created = await documented(response, Attachment);
    expect([created.kind, created.contentType]).toEqual(['file', 'text/plain; charset=utf-8']);
    const project = await services.projects.getByKey(owner, 'TAIL');
    const issue = await services.issues.create(owner, project.id, {
      title: 'Logs',
      body: created.markdown,
    });
    const list = await documented(
      await call(listAttachments, { token, params: { key: issue.key } }),
      AttachmentList,
    );
    expect(list.attachments.map((a) => a.id)).toEqual([created.id]);
    const missingName = await call(uploadAttachment, {
      method: 'POST',
      token,
      params: { key: 'TAIL' },
      body: 'x',
    });
    expect(missingName.status).toBe(400);
  });

  test('an image serves inline with nosniff and a sandbox, and answers byte ranges', async () => {
    const { services } = t();
    const { owner } = await setup();
    const project = await services.projects.getByKey(owner, 'TAIL');
    const png = await services.attachments.upload(owner, project.id, {
      filename: 'shot.png',
      body: new Blob([PNG]).stream(),
    });
    const opened = () => services.attachments.open(owner, png.id);
    const whole = await serveAttachment(await opened(), new Request('http://tail.test/x'));
    expect(whole.status).toBe(200);
    expect(Object.fromEntries(whole.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-disposition': 'inline; filename=shot.png',
      'x-content-type-options': 'nosniff',
      'content-length': String(PNG.length),
      'accept-ranges': 'bytes',
    });
    expect(whole.headers.get('content-security-policy')).toContain('sandbox');
    expect(Buffer.from(await whole.arrayBuffer()).equals(PNG)).toBe(true);

    const part = await serveAttachment(
      await opened(),
      new Request('http://tail.test/x', { headers: { range: 'bytes=1-3' } }),
    );
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 1-3/${PNG.length}`);
    expect(await part.text()).toBe('PNG');

    const beyond = await serveAttachment(
      await opened(),
      new Request('http://tail.test/x', { headers: { range: 'bytes=9999-' } }),
    );
    expect(beyond.status).toBe(416);
    expect(beyond.headers.get('content-range')).toBe(`bytes */${PNG.length}`);
  });

  test('an SVG is accepted but only ever downloads', async () => {
    const { services } = t();
    const { owner, token } = await setup();
    const svg = await documented(await upload(token, 'logo.svg', SVG), Attachment);
    expect(svg.markdown).toBe(`[logo.svg](${svg.url})`);
    const response = await serveAttachment(
      await services.attachments.open(owner, svg.id),
      new Request('http://tail.test/x'),
    );
    expect(response.headers.get('content-type')).toBe('image/svg+xml');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename=logo.svg');
  });

  test('a token reads attachments when there is no session, and a bad token reads nothing', async () => {
    const { services } = t();
    const { owner, token } = await setup();
    const withToken = new Request('http://tail.test/x', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect((await attachmentReader(null, withToken, services))?.userId).toBe(owner.userId);
    const bad = new Request('http://tail.test/x', {
      headers: { authorization: 'Bearer tail_pat_no' },
    });
    expect(await attachmentReader(null, bad, services)).toBeNull();
    expect(await attachmentReader(owner, bad, services)).toBe(owner);
  });

  test('a file over the cap answers 413 and an unknown type 422', async () => {
    const { token } = await setup();
    const html = await upload(token, 'x.html', '<html></html>');
    expect(html.status).toBe(422);
    const huge = await call(uploadAttachment, {
      method: 'POST',
      token,
      path: '/api/v1/projects/TAIL/attachments?filename=big.png',
      params: { key: 'TAIL' },
      body: 'x',
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(1024 ** 3) },
    });
    expect(huge.status).toBe(413);
  });
});

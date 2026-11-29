import { describe, expect, test } from 'bun:test';
import {
  AttachmentFilename,
  absoluteAttachmentLinks,
  attachmentMarkdown,
  attachmentPath,
  referencedAttachmentIds,
  relativeAttachmentLinks,
} from './attachment.ts';
import { AttachmentId } from './ids.ts';

const id = AttachmentId.parse('0193a0d2-0000-7000-8000-00000000000a');
const other = '0193a0d2-0000-7000-8000-00000000000b';

describe('attachments', () => {
  test('a filename loses its directories and control characters', () => {
    expect(AttachmentFilename.parse('C:\\Users\\me\\shot.png')).toBe('shot.png');
    expect(AttachmentFilename.parse('../../etc/passwd')).toBe('passwd');
    expect(AttachmentFilename.parse('re\u0000port\u202e.txt')).toBe('report.txt');
    expect(AttachmentFilename.safeParse('dir/').success).toBe(false);
  });

  test('the path encodes the name so spaces and slashes stay in one segment', () => {
    expect(attachmentPath(id, 'my shot#1.png')).toBe(`/attachments/${id}/my%20shot%231.png`);
  });

  test('an image embeds and any other file links, with brackets escaped', () => {
    expect(attachmentMarkdown({ id, filename: 'a.png', kind: 'image' })).toBe(
      `![a.png](/attachments/${id}/a.png)`,
    );
    expect(attachmentMarkdown({ id, filename: 'log [1].txt', kind: 'file' })).toBe(
      `[log \\[1\\].txt](/attachments/${id}/log%20%5B1%5D.txt)`,
    );
  });

  test('references are found once each, whether relative or absolute', () => {
    const body = `![a](/attachments/${id}/a.png) and [b](https://tail.example.com/attachments/${other.toUpperCase()}/b.txt) and again /attachments/${id}/a.png`;
    expect(referencedAttachmentIds(body)).toEqual([id, other]);
    expect(referencedAttachmentIds('/attachments/not-an-id/x')).toEqual([]);
  });

  test('links leave Tail absolute and come back relative, leaving other text alone', () => {
    const origin = 'https://tail.example.com';
    const body = `![a](/attachments/${id}/a.png) see /attachments/ and [x](https://elsewhere.test/attachments/${id}/x)`;
    const out = absoluteAttachmentLinks(body, origin);
    expect(out).toBe(
      `![a](${origin}/attachments/${id}/a.png) see /attachments/ and [x](https://elsewhere.test/attachments/${id}/x)`,
    );
    expect(relativeAttachmentLinks(out, origin)).toBe(body);
  });
});

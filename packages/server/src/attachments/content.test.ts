import { describe, expect, test } from 'bun:test';
import { servesInline, sniffContentType } from './content.ts';
import { capped, peek, TooLargeError } from './stream.ts';

const hex = (value: string) => Buffer.from(value.replace(/\s/g, ''), 'hex');
const PNG = hex('89504e470d0a1a0a 0000000d49484452 00000001000000010806000000 1f15c489');
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1');
const JPEG = hex('ffd8ffe000104a46494600010100000100010000ffd9');
const PDF = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n', 'latin1');
const MP4 = hex('0000001c667479706973 6f6d0000020069736f6d69736f326d703431 00000008 66726565');
const ELF = hex('7f454c460201010000000000000000000200');

describe('sniffContentType', () => {
  test('binary types come from the bytes, whatever the name says', async () => {
    expect(await sniffContentType(PNG, 'notes.txt')).toBe('image/png');
    expect(await sniffContentType(GIF, 'party.gif')).toBe('image/gif');
    expect(await sniffContentType(JPEG, 'photo.jpg')).toBe('image/jpeg');
    expect(await sniffContentType(PDF, 'spec.pdf')).toBe('application/pdf');
    expect(await sniffContentType(MP4, 'clip.mp4')).toBe('video/mp4');
  });

  test('a detected type off the allow-list is refused even with an allowed extension', async () => {
    expect(await sniffContentType(ELF, 'screenshot.png')).toBeNull();
  });

  test('text is accepted by extension only when the bytes are UTF-8 text', async () => {
    expect(await sniffContentType(Buffer.from('{"ok":true}'), 'data.json')).toBe(
      'application/json',
    );
    expect(await sniffContentType(Buffer.from('a,b\n1,2\n'), 'rows.csv')).toBe(
      'text/csv; charset=utf-8',
    );
    expect(await sniffContentType(Buffer.from('ünïcode log line'), 'app.log')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(await sniffContentType(Buffer.from([0x61, 0x00, 0x62]), 'app.log')).toBeNull();
    expect(await sniffContentType(Buffer.from([0xc3, 0x28, 0x61]), 'bad.txt')).toBeNull();
    expect(await sniffContentType(Buffer.from('<html><script>x</script>'), 'page.html')).toBeNull();
    expect(await sniffContentType(Buffer.from('plain words'), 'README')).toBeNull();
  });

  test('a UTF-8 character cut off at the end of the sniffed bytes still counts as text', async () => {
    const head = Buffer.concat([Buffer.from('x'.repeat(10)), Buffer.from('é').subarray(0, 1)]);
    expect(await sniffContentType(head, 'cut.txt')).toBe('text/plain; charset=utf-8');
  });

  test('SVG is accepted only when it looks like SVG, and never renders inline', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expect(await sniffContentType(svg, 'logo.svg')).toBe('image/svg+xml');
    expect(await sniffContentType(Buffer.from('just text'), 'logo.svg')).toBeNull();
    expect(servesInline('image/svg+xml')).toBe(false);
    expect(servesInline('image/gif')).toBe(true);
    expect(servesInline('video/webm')).toBe(true);
    expect(servesInline('application/pdf')).toBe(false);
  });
});

function streamOf(...chunks: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(typeof c === 'string' ? Buffer.from(c) : c);
      controller.close();
    },
  });
}

const text = (stream: ReadableStream<Uint8Array>) => new Response(stream).text();

describe('upload streams', () => {
  test('peek returns the first bytes and replays the whole stream', async () => {
    const { head, body } = await peek(streamOf('ab', 'cd', 'ef'), 3);
    expect(Buffer.from(head).toString()).toBe('abc');
    expect(await text(body)).toBe('abcdef');
  });

  test('peek on a stream shorter than asked returns all of it', async () => {
    const { head, body } = await peek(streamOf('hi'), 100);
    expect(Buffer.from(head).toString()).toBe('hi');
    expect(await text(body)).toBe('hi');
  });

  test('the cap passes a body at the limit and fails one byte over, while streaming', async () => {
    expect(await text(capped(streamOf('12345', '67890'), 10))).toBe('1234567890');
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    await expect(text(capped(endless, 4096))).rejects.toBeInstanceOf(TooLargeError);
    expect(pulled).toBeLessThan(20);
  });
});

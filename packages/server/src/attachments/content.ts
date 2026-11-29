import { fileTypeFromBuffer } from 'file-type';

/** Bytes to read before deciding a file's type; file-type needs at most this many. */
export const SNIFF_BYTES = 4100;

const DETECTED = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'application/pdf',
  'application/zip',
]);

const INLINE = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

const TEXT_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  json: 'application/json',
  csv: 'text/csv; charset=utf-8',
  svg: 'image/svg+xml',
};

export const ALLOWED_KINDS =
  'PNG, JPEG, GIF, WebP, AVIF, MP4, WebM, MOV, PDF, ZIP, SVG, and UTF-8 text (.txt, .log, .json, .csv)';

/**
 * The content type of an upload, decided from its first bytes and never from what the client
 * claims. Text formats have no magic number, so those are accepted by extension only when the
 * bytes are UTF-8 text. Returns null for anything off the allow-list.
 */
export async function sniffContentType(head: Uint8Array, filename: string): Promise<string | null> {
  const detected = await fileTypeFromBuffer(head);
  if (detected) return DETECTED.has(detected.mime) ? detected.mime : null;
  const extension = filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  const textType = TEXT_BY_EXTENSION[extension];
  if (!textType || !isUtf8Text(head)) return null;
  if (extension === 'svg' && !new TextDecoder().decode(head).includes('<svg')) return null;
  return textType;
}

/** Images and video render in the page; everything else, SVG included, only downloads. */
export function servesInline(contentType: string): boolean {
  return INLINE.has(contentType);
}

export function isImage(contentType: string): boolean {
  return servesInline(contentType) && contentType.startsWith('image/');
}

export function isVideo(contentType: string): boolean {
  return contentType.startsWith('video/');
}

function isUtf8Text(head: Uint8Array): boolean {
  if (head.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

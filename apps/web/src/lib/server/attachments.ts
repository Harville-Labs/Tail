import type { UserActor } from '@tail/domain';
import type {
  AttachmentView,
  ByteRange,
  OpenAttachment,
  Services,
  UploadInput,
} from '@tail/server';
import { create as contentDisposition } from 'content-disposition';
import { combineRanges, parse as parseRange } from 'range-parser';
import { ApiError } from './api/http.ts';
import { bearerToken } from './bearer.ts';

export type RangeChoice =
  | { kind: 'full' }
  | { kind: 'partial'; range: ByteRange }
  | { kind: 'unsatisfiable' };

/** Serves one byte range when asked for one; a malformed or multi-range header gets the whole file. */
export function chooseRange(size: number, header: string | null): RangeChoice {
  if (!header) return { kind: 'full' };
  const parsed = parseRange(size, header);
  if (parsed.type !== 'bytes' || parsed.code & 1) return { kind: 'full' };
  if (parsed.ranges.length === 0) return size === 0 ? { kind: 'full' } : { kind: 'unsatisfiable' };
  const ranges = combineRanges(parsed.ranges);
  const [only] = ranges;
  return ranges.length === 1 && only
    ? { kind: 'partial', range: { start: only.start, end: only.end } }
    : { kind: 'full' };
}

/**
 * Headers that keep a user's file from running as part of Tail: the type is the sniffed one and
 * may not be second-guessed, the document is sandboxed with no scripts, and anything but an image
 * or a video downloads instead of rendering.
 */
export function attachmentHeaders(attachment: AttachmentView): Headers {
  return new Headers({
    'content-type': attachment.contentType,
    'content-disposition': contentDisposition(attachment.filename, {
      type: attachment.kind === 'file' ? 'attachment' : 'inline',
    }),
    'x-content-type-options': 'nosniff',
    'content-security-policy':
      "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    'cross-origin-resource-policy': 'same-origin',
    'referrer-policy': 'no-referrer',
    'cache-control': 'private, max-age=3600',
    'accept-ranges': 'bytes',
  });
}

export async function serveAttachment(opened: OpenAttachment, request: Request): Promise<Response> {
  const { attachment } = opened;
  const headers = attachmentHeaders(attachment);
  const size = attachment.sizeBytes;
  const choice = chooseRange(size, request.headers.get('range'));
  if (choice.kind === 'unsatisfiable') {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const head = request.method === 'HEAD';
  if (choice.kind === 'partial') {
    const { start, end } = choice.range;
    headers.set('content-range', `bytes ${start}-${end}/${size}`);
    headers.set('content-length', String(end - start + 1));
    return new Response(head ? null : await opened.read(choice.range), { status: 206, headers });
  }
  headers.set('content-length', String(size));
  return new Response(head ? null : await opened.read(), { status: 200, headers });
}

/** The upload a request carries: the raw body, named by `?filename=`. */
export function uploadFrom(request: Request, url: URL): UploadInput {
  const filename = url.searchParams.get('filename');
  if (!filename) {
    throw new ApiError(
      400,
      'bad_request',
      'Name the file with ?filename=, like ?filename=screenshot.png.',
    );
  }
  if (!request.body) throw new ApiError(400, 'bad_request', 'Send the file as the request body.');
  const declared = Number(request.headers.get('content-length'));
  return {
    filename,
    body: request.body,
    declaredSize: Number.isFinite(declared) && declared > 0 ? declared : null,
  };
}

/** A browser session, or else a personal API token, so scripts can fetch what they upload. */
export async function attachmentReader(
  session: UserActor | null,
  request: Request,
  services: Services,
): Promise<UserActor | null> {
  if (session) return session;
  const token = bearerToken(request);
  return token ? services.apiTokens.verify(token, 'api') : null;
}

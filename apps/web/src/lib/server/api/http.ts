import {
  InvalidInputError,
  RateLimitedError,
  ServiceError,
  type ServiceErrorCode,
} from '@tail/server';

export type ApiErrorCode =
  | ServiceErrorCode
  | 'bad_request'
  | 'unauthorized'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'rate_limited'
  | 'internal';

export type ErrorIssue = { path: string; message: string };

/** An error the API answers with its own status and code, for failures that happen before a service runs. */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

const SERVICE_STATUS: Record<ServiceErrorCode, number> = {
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  invalid: 422,
  payload_too_large: 413,
  rate_limited: 429,
};

function errorBody(code: ApiErrorCode, message: string, issues?: readonly ErrorIssue[]) {
  return { error: { code, message, ...(issues && issues.length > 0 && { issues }) } };
}

/** Turns any thrown value into the API's JSON error response. */
export function errorResponse(caught: unknown): Response {
  if (caught instanceof ApiError) {
    return Response.json(errorBody(caught.code, caught.message), {
      status: caught.status,
      headers: caught.headers,
    });
  }
  if (caught instanceof ServiceError) {
    const issues = caught instanceof InvalidInputError ? caught.issues : undefined;
    const headers: Record<string, string> =
      caught instanceof RateLimitedError ? { 'retry-after': String(caught.retryAfterSeconds) } : {};
    return Response.json(errorBody(caught.code, caught.message, issues), {
      status: SERVICE_STATUS[caught.code],
      headers,
    });
  }
  console.error('api: unexpected error:', describeError(caught));
  return Response.json(
    errorBody('internal', 'Something went wrong on the server. Try again later.'),
    {
      status: 500,
    },
  );
}

/**
 * Names the innermost cause without the outer messages, which for database errors include the
 * query parameters, and so issue bodies and reporter emails.
 */
function describeError(caught: unknown): string {
  let error: unknown = caught;
  while (error instanceof Error && error.cause instanceof Error) error = error.cause;
  if (!(error instanceof Error)) return String(typeof error);
  return `${error.name}: ${error.message}\n${error.stack?.split('\n').slice(1).join('\n') ?? ''}`;
}

export async function respond(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (caught) {
    return errorResponse(caught);
  }
}

/**
 * Reads a JSON body of at most `limit` bytes. The limit is enforced on the declared length and
 * again while streaming, so a missing or false Content-Length cannot get past it.
 */
export async function readJson(request: Request, limit: number): Promise<unknown> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    throw new ApiError(415, 'unsupported_media_type', 'Send the body as application/json.');
  }
  const tooLarge = () =>
    new ApiError(413, 'payload_too_large', `The body must be at most ${limit} bytes.`);
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw tooLarge();

  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, 'bad_request', 'The body is not valid JSON.');
  }
}

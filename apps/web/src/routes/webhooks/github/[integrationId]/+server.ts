import { error, json } from '@sveltejs/kit';
import { runtime } from '#lib/server/runtime.ts';
import type { RequestHandler } from './$types';

const MAX_BODY_BYTES = 5 * 1024 * 1024;

const STATUS = { queued: 202, ignored: 200, unauthorized: 401, not_found: 404 } as const;

export const POST: RequestHandler = async ({ request, params }) => {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY_BYTES) error(413, 'The webhook payload is larger than 5 MiB.');
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) {
    error(413, 'The webhook payload is larger than 5 MiB.');
  }
  const { sync } = await runtime();
  const outcome = await sync.receiveWebhook({
    provider: 'github',
    integrationId: params.integrationId,
    request: { headers: request.headers, rawBody },
  });
  return json({ outcome }, { status: STATUS[outcome] });
};

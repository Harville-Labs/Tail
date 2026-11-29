import { error, json, type RequestHandler } from '@sveltejs/kit';
import type { ProviderKind } from '@tail/server/providers';
import { runtime } from './runtime.ts';
import { notJson } from './webhook-body.ts';

const MAX_BODY_BYTES = 5 * 1024 * 1024;

const STATUS = { queued: 202, ignored: 200, unauthorized: 401, not_found: 404 } as const;

/** Checks a provider's webhook delivery and queues a pull; the sync job does the rest. */
export function webhookHandler(provider: ProviderKind): RequestHandler<{ integrationId: string }> {
  return async ({ request, params }) => {
    const refused = notJson(provider, request.headers);
    if (refused) error(415, refused);
    const length = Number(request.headers.get('content-length') ?? 0);
    if (length > MAX_BODY_BYTES) error(413, 'The webhook payload is larger than 5 MiB.');
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) {
      error(413, 'The webhook payload is larger than 5 MiB.');
    }
    const { sync } = await runtime();
    const outcome = await sync.receiveWebhook({
      provider,
      integrationId: params.integrationId,
      request: { headers: request.headers, rawBody },
    });
    return json({ outcome }, { status: STATUS[outcome] });
  };
}

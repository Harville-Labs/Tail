import { error, json, type RequestHandler } from '@sveltejs/kit';
import type { WebhookOutcome } from '@tail/server';
import type { ProviderKind, WebhookRequest } from '@tail/server/providers';
import { runtime } from './runtime.ts';
import { notJson } from './webhook-body.ts';

const MAX_BODY_BYTES = 5 * 1024 * 1024;

const STATUS = { queued: 202, ignored: 200, unauthorized: 401, not_found: 404 } as const;

/** Reads a delivery's body within the size cap and hands it to `receive`; sync does the rest. */
function handler<P extends Partial<Record<string, string>>>(
  provider: ProviderKind,
  receive: (request: WebhookRequest, params: P) => Promise<WebhookOutcome>,
): RequestHandler<P> {
  return async ({ request, params }) => {
    const refused = notJson(provider, request.headers);
    if (refused) error(415, refused);
    const length = Number(request.headers.get('content-length') ?? 0);
    if (length > MAX_BODY_BYTES) error(413, 'The webhook payload is larger than 5 MiB.');
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) {
      error(413, 'The webhook payload is larger than 5 MiB.');
    }
    const outcome = await receive({ headers: request.headers, rawBody }, params);
    return json({ outcome }, { status: STATUS[outcome] });
  };
}

/** GitLab: one webhook per integration, signed with that integration's secret. */
export const gitlabWebhook = handler<{ integrationId: string }>(
  'gitlab',
  async (request, params) => {
    const { sync } = await runtime();
    return sync.receiveWebhook({
      provider: 'gitlab',
      integrationId: params.integrationId,
      request,
    });
  },
);

/** GitHub: the app's one webhook, signed with the app's secret, for every installation. */
export const githubAppWebhook = handler<Record<string, never>>('github', async (request) => {
  const { sync } = await runtime();
  return sync.receiveAppWebhook({ request });
});

import { error, type RequestHandler } from '@sveltejs/kit';
import { runtime } from '../runtime.ts';
import type { SlackDeps, SlackRequest } from './handlers.ts';

const MAX_BODY_BYTES = 1024 * 1024;

export const SLACK_OFF =
  'Slack is not configured on this Tail server. Set SLACK_SIGNING_SECRET, SLACK_CLIENT_ID, and SLACK_CLIENT_SECRET; see docs/integrations/slack.md.';

/** The web runtime's Slack dependencies, or a 404 when Slack is off. */
export async function slackRuntime() {
  const rt = await runtime();
  if (!rt.config.slack) error(404, SLACK_OFF);
  const deps: SlackDeps = {
    services: rt.services,
    slack: rt.slack,
    signer: rt.signer,
    origin: rt.config.origin,
    signingSecret: rt.config.slack.signingSecret,
    fetch: globalThis.fetch,
  };
  return { deps, slackConfig: rt.config.slack };
}

/** Adapts a signed Slack request handler to a SvelteKit POST route. */
export function slackEndpoint(
  handler: (req: SlackRequest, deps: SlackDeps) => Promise<Response>,
): RequestHandler {
  return async ({ request }) => {
    const { deps } = await slackRuntime();
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
      error(413, 'The Slack request is larger than 1 MiB.');
    }
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES)
      error(413, 'The Slack request is larger than 1 MiB.');
    return handler({ headers: request.headers, rawBody }, deps);
  };
}

import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { clientAddress } from '../client-address.ts';
import { runtime } from '../runtime.ts';
import { respond } from './http.ts';
import { createIntakeLimits, intakePreflight, intakeSubmit } from './intake.ts';
import type { ApiRequest, Handler } from './resources.ts';

async function apiRequest(event: RequestEvent): Promise<ApiRequest> {
  const { config } = await runtime();
  return {
    request: event.request,
    url: event.url,
    params: event.params as Record<string, string>,
    clientAddress: clientAddress(event.request.headers, config.trustedProxyHeader, () =>
      event.getClientAddress(),
    ),
  };
}

/** Adapts an API handler to a SvelteKit route, with the web runtime's services. */
export function endpoint(handler: Handler): RequestHandler {
  return async (event) => {
    const { services } = await runtime();
    const req = await apiRequest(event);
    return respond(() => handler(req, { services }));
  };
}

async function intakeDeps() {
  const { services, rateLimits } = await runtime();
  return { services, limits: createIntakeLimits(rateLimits) };
}

export const intake = {
  POST: (async (event) =>
    intakeSubmit(await apiRequest(event), await intakeDeps())) satisfies RequestHandler,
  OPTIONS: (async (event) => {
    const deps = await intakeDeps();
    return respond(async () => intakePreflight(await apiRequest(event), deps));
  }) satisfies RequestHandler,
};

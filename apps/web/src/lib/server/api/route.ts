import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { runtime } from '../runtime.ts';
import { clientAddress } from './client-address.ts';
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

const limits = createIntakeLimits();

export const intake = {
  POST: (async (event) => {
    const { services } = await runtime();
    return intakeSubmit(await apiRequest(event), { services, limits });
  }) satisfies RequestHandler,
  OPTIONS: (async (event) => {
    const { services } = await runtime();
    return respond(async () => intakePreflight(await apiRequest(event), { services, limits }));
  }) satisfies RequestHandler,
};

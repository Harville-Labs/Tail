const FORM_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Paths that take form posts from other servers and prove them another way: the one-click
 * unsubscribe link carries a signed token, and Slack requests and provider webhooks carry a
 * signature. Webhooks then refuse form-encoded bodies with a message that says to send JSON.
 */
const EXEMPT = ['/email/unsubscribe', '/integrations/slack/', '/webhooks/'];

/**
 * SvelteKit's own origin check, with exempt paths. SvelteKit cannot exempt a path, and RFC 8058
 * one-click unsubscribe posts a form from the mail provider with no Origin header.
 */
export function crossSiteFormForbidden(request: Request, url: URL): boolean {
  if (!MUTATING.has(request.method)) return false;
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!FORM_TYPES.includes(type)) return false;
  if (request.headers.get('origin') === url.origin) return false;
  return !EXEMPT.some(
    (path) => url.pathname === path || (path.endsWith('/') && url.pathname.startsWith(path)),
  );
}

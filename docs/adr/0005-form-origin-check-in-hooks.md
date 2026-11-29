# 0005. The cross-site form check runs in hooks, with exempt paths

- Status: Accepted
- Date: 2026-11-29

## Context

SvelteKit refuses a `POST`, `PUT`, `PATCH`, or `DELETE` with a form content type when its `Origin` header isn't the app's own. That stops cross-site request forgery against form actions. It applies to every route, and SvelteKit can only trust extra origins, not exempt paths.

Two kinds of form post legitimately come from other servers with no `Origin` header. RFC 8058 one-click unsubscribe: a mail provider posts `List-Unsubscribe=One-Click` to the URL in an alert's header. Slack commands and interactions: Slack posts `application/x-www-form-urlencoded`. Both prove themselves another way, a signed token and a request signature, and neither acts on a browser session. Under SvelteKit's check, both get 403 in a production build. Development builds skip the check, which hid it.

## Decision

SvelteKit's check is off (`csrf.trustedOrigins: ['*']` in `apps/web/vite.config.ts`). `crossSiteFormForbidden` in `apps/web/src/lib/server/csrf.ts` runs the same rule in `hooks.server.ts`, before sessions are read, with `/email/unsubscribe` and `/integrations/slack/` exempt. Its tests cover same-origin, foreign-origin, missing-origin, JSON, and exempt requests.

## Alternatives considered

- **Unsubscribe by GET**: link scanners and prefetchers would unsubscribe people, and RFC 8058 requires a POST.
- **A separate server or path prefix outside SvelteKit**: more moving parts for two routes.

## Consequences

A new route that takes form posts from another server must be added to the exempt list and must authenticate the request itself. Everything else keeps SvelteKit's protection, now in development too.

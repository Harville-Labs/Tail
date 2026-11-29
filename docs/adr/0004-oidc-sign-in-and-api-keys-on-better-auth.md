# 0004. OIDC sign-in through better-auth's generic OAuth plugin, API tokens through its API key plugin

- Status: Accepted
- Date: 2026-11-29

## Context

Tail should not hand-roll auth. Sessions and email and password already come from better-auth. Two parts did not:

- There was no way to sign in with the identity provider an organization already runs (Keycloak, Authentik, Okta, Entra ID, Google, and others).
- Personal API tokens for REST and MCP were a hand-written table, token generator, and SHA-256 lookup in `services/api-tokens.ts`.

Operators configure Tail through environment variables (and so Helm values). They need several providers at once, an SSO-only mode, auto-provisioning limited to their email domains, an IdP group that grants instance admin, and account linking that can't be used to take over an account.

better-auth 1.7.29 offers two OIDC plugins.

- **`better-auth/plugins/generic-oauth`** ships inside `better-auth`. Each provider is a config object, so it can be built from env at startup. It uses OIDC discovery, PKCE, and nonce binding, and with `requireIdTokenVerification` it refuses to register a provider unless discovery gives an issuer and JWKS to verify ID tokens against. Providers become ordinary social providers, so better-auth's account linking, `validateUserInfo`, and database hooks apply unchanged.
- **`@better-auth/sso`** is a separate package that adds SAML (and with it `samlify`, `@xmldom/xmldom`, and `fast-xml-parser`). Its providers live in an `ssoProvider` table and are registered at runtime through `/sso/register`, which by default lets any signed-in user register up to 10 providers. It matches providers by email domain, verifies domains by DNS, and provisions into the organization plugin. Env-configured providers exist only as `defaultSSO`, which its own docs describe as for testing.

## Decision

OIDC sign-in uses `genericOAuth`. `config.ts` reads `OIDC_PROVIDERS` and the `OIDC_<ID>_*` variables for each provider, and `createAuth` turns them into generic OAuth configs with `requireIdTokenVerification: true`. On top of that, Tail adds only policy:

- `AUTH_PASSWORD_ENABLED=false` turns off better-auth's email and password routes.
- `AUTH_ALLOWED_EMAIL_DOMAINS` is enforced in better-auth's `user.validateUserInfo` gate when a user is created. For OIDC it also requires a verified email.
- `OIDC_<ID>_ADMIN_VALUES` maps a claim in the verified ID token to `instance_role`, re-applied on every sign-in through that provider, in better-auth's account database hooks.
- Account linking stays on better-auth's defaults: a provider login links to an existing user only when the provider says the email is verified and the local account's email is verified too.

API tokens use `@better-auth/api-key`, pinned to the installed better-auth version. Its `api_keys` table replaces `api_tokens`. `services.apiTokens` keeps its interface and calls `auth.api.createApiKey`, `updateApiKey`, and `verifyApiKey`; scopes are the key's `permissions`. The plugin's HTTP routes are disabled, so tokens are minted only through the service, which keeps the rule that a token cannot mint tokens. Its per-key rate limit is off; REST and MCP limits belong at the edge.

## Alternatives considered

- **`@better-auth/sso`**: runtime registration open to users, a DB table for providers, and SAML dependencies Tail does not need yet. Env-configured providers are its testing path. If SAML or admin-managed providers in the UI are needed later, a new ADR can add it alongside generic OAuth.
- **Both plugins**: two ways to configure a provider and two callback paths, for no current requirement.
- **Keep the hand-written tokens**: works, but it is auth code Tail would own, test, and audit alone.

## Consequences

Providers are read-only in the UI: an instance admin sees them at `/admin/sign-in`, and changes need a redeploy. A provider's redirect URI is `<ORIGIN>/api/auth/callback/<id>`. The admin claim must be in the ID token. When a provider maps admins, the IdP decides: removing someone from the group demotes them at their next sign-in, and users created through that provider skip the first-user-becomes-admin rule. Existing `api_tokens` rows are dropped by migration `0002_api_keys`; no installs existed when it shipped. Expired API keys are deleted by the plugin when it next runs, so they leave the token list instead of showing as expired.

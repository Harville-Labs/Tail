# Single sign-on with OIDC

Tail signs people in with any OpenID Connect provider: Keycloak, Authentik, Okta, Entra ID, Google, Auth0, Zitadel, Dex, and others. You can configure several at once. Sign-in runs through better-auth's generic OAuth plugin with discovery, PKCE, and ID token signature checks ([ADR 0004](../adr/0004-oidc-sign-in-and-api-keys-on-better-auth.md)).

The Keycloak steps below were tested end to end against Keycloak 26. The other providers follow their vendors' documented OIDC setup and have not been run against Tail yet.

## How configuration works

Everything is set with environment variables, read once at startup. With Docker Compose, put them in the stack's environment ([compose.md](compose.md)). With Helm, put plain values in `extraEnv` and client secrets in a Secret listed in `extraEnvFrom` ([helm.md](helm.md)):

```yaml
extraEnv:
  - name: OIDC_PROVIDERS
    value: keycloak
  - name: OIDC_KEYCLOAK_ISSUER
    value: https://sso.example.com/realms/acme
  - name: OIDC_KEYCLOAK_CLIENT_ID
    value: tail
extraEnvFrom:
  - secretRef:
      name: tail-oidc # holds OIDC_KEYCLOAK_CLIENT_SECRET
```

The variables:

```sh
OIDC_PROVIDERS=keycloak,google            # provider ids: lowercase letters and digits

OIDC_KEYCLOAK_NAME="Company SSO"          # button label; defaults to the id
OIDC_KEYCLOAK_ISSUER=https://sso.example.com/realms/acme
OIDC_KEYCLOAK_CLIENT_ID=tail
OIDC_KEYCLOAK_CLIENT_SECRET=...           # from a Secret
OIDC_KEYCLOAK_ADMIN_VALUES=tail-admins    # optional: who becomes instance admin

AUTH_PASSWORD_ENABLED=false               # optional: SSO only
AUTH_ALLOWED_EMAIL_DOMAINS=example.com    # optional: who may get an account
```

Each provider reads these variables, with `<ID>` the provider id in capitals:

| Variable                  | Required | Default                | What it does                                                                                                                                                  |
| ------------------------- | -------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OIDC_<ID>_ISSUER`        | yes      |                        | The issuer URL. Tail fetches `<issuer>/.well-known/openid-configuration`. Must be `https://` in production.                                                   |
| `OIDC_<ID>_CLIENT_ID`     | yes      |                        | The client (application) id you registered.                                                                                                                   |
| `OIDC_<ID>_CLIENT_SECRET` | yes      |                        | The client secret.                                                                                                                                            |
| `OIDC_<ID>_NAME`          | no       | the id                 | Shown on the button: "Continue with <name>".                                                                                                                  |
| `OIDC_<ID>_SCOPES`        | no       | `openid email profile` | Scopes to request, separated by spaces or commas.                                                                                                             |
| `OIDC_<ID>_ADMIN_VALUES`  | no       | unset                  | Values of the admin claim that make a user an instance admin, separated by commas.                                                                            |
| `OIDC_<ID>_ADMIN_CLAIM`   | no       | `groups`               | The ID token claim to read. It may be a string or a list of strings.                                                                                          |
| `OIDC_<ID>_TRUST_EMAIL`   | no       | `false`                | Treat this provider's email addresses as verified even when it does not send `email_verified: true`. Turn it on only for a provider whose emails you control. |

Tail refuses to start, and names the variable, when a provider's settings are incomplete, when a variable starting with `OIDC_` belongs to no listed provider, or when password sign-in is off and no provider is listed.

### The redirect URI

Register this redirect (callback) URI with your provider, with `ORIGIN` exactly as Tail is configured:

```
<ORIGIN>/api/auth/callback/<id>
```

For `ORIGIN=https://tail.example.com` and the id `keycloak`, that is `https://tail.example.com/api/auth/callback/keycloak`. An instance admin can see each provider's URI at `/admin/sign-in`.

## What happens at sign-in

- **New users.** The first sign-in through a provider creates the Tail account. With `AUTH_ALLOWED_EMAIL_DOMAINS` set, only addresses at those exact domains get an account (`example.com` does not admit `mail.example.com`), and the provider must report the email as verified. The domain list applies to email and password sign-ups too.
- **Existing users.** A provider login joins an existing Tail account with the same email only when the provider reports the email as verified and the Tail account's email is verified. Accounts made with a password are not verified, because Tail sends no email, so a password user who tries SSO is told to sign in the way they did before. This stops someone who registered `you@example.com` with a password from taking over your SSO login.
- **Instance admins.** With `OIDC_<ID>_ADMIN_VALUES` set, every sign-in through that provider sets the user's instance role from the claim: admin when it matches, user when it does not. Removing someone from the group demotes them at their next sign-in. Users created through such a provider are never made admin just for being first. Without a mapping, the first account created on the instance becomes admin.
- **SSO only.** `AUTH_PASSWORD_ENABLED=false` removes the email and password forms from `/sign-in` and `/sign-up` and turns off better-auth's password routes.

API tokens for REST and MCP do not change: people create them while signed in, however they signed in.

## Keycloak

1. In your realm, create a client: **Clients → Create client**, type **OpenID Connect**, client id `tail`. Turn on **Client authentication** (a confidential client) and **Standard flow**.
2. Set **Valid redirect URIs** to `https://tail.example.com/api/auth/callback/keycloak`.
3. Copy the secret from the **Credentials** tab.
4. To map admins, open **Clients → tail → Client scopes → tail-dedicated → Add mapper → By configuration → Group Membership**. Set the token claim name to `groups`, turn **Full group path** off, and keep **Add to ID token** on. Create a group such as `tail-admins`.
5. Make sure users have an email and **Email verified** on.

```sh
OIDC_PROVIDERS=keycloak
OIDC_KEYCLOAK_NAME=Keycloak
OIDC_KEYCLOAK_ISSUER=https://keycloak.example.com/realms/<realm>
OIDC_KEYCLOAK_CLIENT_ID=tail
OIDC_KEYCLOAK_CLIENT_SECRET=<secret>
OIDC_KEYCLOAK_ADMIN_VALUES=tail-admins
```

For development, `docker compose -f deploy/dev/keycloak/compose.yaml up -d --wait` starts Keycloak on `http://localhost:8089` with a `tail` realm, the client above (secret `tail-dev-secret`, any `http://localhost:*` redirect), and three users whose password is `password`: `ada@example.test` in `tail-admins`, `sam@example.test`, and `olive@outside.test`. Use `OIDC_KEYCLOAK_ISSUER=http://localhost:8089/realms/tail`.

## Authentik

1. **Applications → Providers → Create → OAuth2/OpenID Provider.** Client type **Confidential**. Set the redirect URI to `https://tail.example.com/api/auth/callback/authentik` (strict matching).
2. Keep the default `openid`, `email`, and `profile` scope mappings; Authentik's profile mapping sends a `groups` claim with group names. Turn on **Include claims in id_token** under advanced protocol settings.
3. Create an application with slug `tail` that uses the provider.

```sh
OIDC_PROVIDERS=authentik
OIDC_AUTHENTIK_NAME=Authentik
OIDC_AUTHENTIK_ISSUER=https://authentik.example.com/application/o/tail/
OIDC_AUTHENTIK_CLIENT_ID=<client id>
OIDC_AUTHENTIK_CLIENT_SECRET=<client secret>
OIDC_AUTHENTIK_ADMIN_VALUES=tail-admins
```

## Okta

1. **Applications → Create App Integration → OIDC - OpenID Connect → Web Application.** Grant type **Authorization Code**.
2. Set the sign-in redirect URI to `https://tail.example.com/api/auth/callback/okta`.
3. To map admins with the default authorization server, open **Security → API → Authorization Servers → default → Claims**, add a claim named `groups` to the **ID Token**, always included, with value type **Groups** and a filter such as "Matches regex `.*`".

```sh
OIDC_PROVIDERS=okta
OIDC_OKTA_NAME=Okta
OIDC_OKTA_ISSUER=https://<your-org>.okta.com/oauth2/default
OIDC_OKTA_CLIENT_ID=<client id>
OIDC_OKTA_CLIENT_SECRET=<client secret>
OIDC_OKTA_ADMIN_VALUES=tail-admins
```

## Microsoft Entra ID

1. **App registrations → New registration.** Supported account types: **this organizational directory only**. Redirect URI platform **Web**, URI `https://tail.example.com/api/auth/callback/entra`.
2. **Certificates & secrets → New client secret.**
3. **Token configuration → Add optional claim → ID → `email`.** Entra does not send `email_verified`, so set `OIDC_ENTRA_TRUST_EMAIL=true` for a single-tenant app whose mail addresses your directory controls.
4. To map admins, **Token configuration → Add groups claim → Security groups**. Entra sends group object ids, so use the id of the admin group, not its name.

```sh
OIDC_PROVIDERS=entra
OIDC_ENTRA_NAME=Microsoft
OIDC_ENTRA_ISSUER=https://login.microsoftonline.com/<tenant id>/v2.0
OIDC_ENTRA_CLIENT_ID=<application (client) id>
OIDC_ENTRA_CLIENT_SECRET=<secret value>
OIDC_ENTRA_TRUST_EMAIL=true
OIDC_ENTRA_ADMIN_VALUES=<admin group object id>
```

## Google

1. In Google Cloud, **APIs & Services → OAuth consent screen**: set it up as **Internal** for a Workspace organization.
2. **Credentials → Create credentials → OAuth client ID → Web application.** Add the authorized redirect URI `https://tail.example.com/api/auth/callback/google`.
3. Google sends no group claim, so leave admin mapping off and use `AUTH_ALLOWED_EMAIL_DOMAINS` to keep accounts to your Workspace domain.

```sh
OIDC_PROVIDERS=google
OIDC_GOOGLE_NAME=Google
OIDC_GOOGLE_ISSUER=https://accounts.google.com
OIDC_GOOGLE_CLIENT_ID=<client id>.apps.googleusercontent.com
OIDC_GOOGLE_CLIENT_SECRET=<client secret>
AUTH_ALLOWED_EMAIL_DOMAINS=example.com
```

## Troubleshooting

- **Sign-in fails as soon as you press the button.** Tail could not read the provider's discovery document at startup and will retry on the next sign-in. Check that the web container can reach `<issuer>/.well-known/openid-configuration` and that the document lists `issuer` and `jwks_uri`; Tail will not use a provider whose ID tokens it cannot verify.
- **"redirect_uri mismatch" at the provider.** The URI registered there must match `<ORIGIN>/api/auth/callback/<id>` character for character, including `https` and any port.
- **"Your email domain is not allowed".** The address is not at a domain in `AUTH_ALLOWED_EMAIL_DOMAINS`.
- **"Your identity provider has not verified your email address".** Mark the email verified in the provider, or set `OIDC_<ID>_TRUST_EMAIL=true` if the provider never sends `email_verified`.
- **A group member is not admin.** The claim has to be in the ID token, not only in the userinfo response, and its values have to match `OIDC_<ID>_ADMIN_VALUES` exactly. Entra sends group ids, and Keycloak sends full paths such as `/tail-admins` unless **Full group path** is off.

import { apiKey } from "@better-auth/api-key";
import { type UserActor, UserId } from "@tail/domain";
import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { type GenericOAuthConfig, genericOAuth } from "better-auth/plugins/generic-oauth";
import { eq } from "drizzle-orm";
import { decodeJwt } from "jose";
import { emailDomainAllowed, instanceRoleFromClaims } from "./auth-policy.ts";
import type { AuthConfig, Config, OidcProviderConfig } from "./config.ts";
import { deriveKey } from "./crypto.ts";
import type { Database } from "./db/client.ts";
import { account, apiKeys, rateLimit, session, user, verification } from "./db/schema/index.ts";
import { type RenderedEmail, renderAccountEmail } from "./mail/render.ts";
import { promoteFirstUser } from "./services/users.ts";

export const API_TOKEN_PREFIX = "tail_pat_";

/**
 * The only header better-auth reads the client address from. The web app's hook overwrites it on
 * every request with the address Tail trusts, so a client-sent copy never reaches better-auth.
 */
export const CLIENT_ADDRESS_HEADER = "x-tail-client-address";

/** Tail mints and lists API tokens only through `services.apiTokens`, so the plugin's HTTP routes stay off. */
const API_KEY_ROUTES = ["create", "get", "list", "update", "delete", "verify"].map(
  (route) => `/api-key/${route}`,
);

/** A rejected bearer token is an expected outcome, which the API key plugin logs as an error. */
function logAuth(level: "debug" | "info" | "warn" | "error", message: string, ...args: unknown[]) {
  if (message.startsWith("Failed to validate API key")) return;
  const write = level === "error" ? console.error : level === "warn" ? console.warn : console.info;
  write(`[better-auth] ${message}`, ...args);
}

export function oidcRedirectUri(origin: string, providerId: string): string {
  return `${origin}/api/auth/callback/${providerId}`;
}

function oidcProvider(provider: OidcProviderConfig): GenericOAuthConfig {
  return {
    providerId: provider.id,
    name: provider.name,
    discoveryUrl: `${provider.issuer}/.well-known/openid-configuration`,
    requireIdTokenVerification: true,
    clientId: provider.clientId,
    clientSecret: provider.clientSecret,
    scopes: provider.scopes,
    ...(provider.trustEmail && { mapProfileToUser: () => ({ emailVerified: true }) }),
  };
}

/**
 * Every new user gets an account row in the same transaction, so account hooks see every sign-up
 * and every OIDC sign-in. A provider with an admin mapping decides the role from the verified ID
 * token on each sign-in; everyone else falls back to the first-user rule.
 */
async function syncInstanceRole(
  db: Database,
  auth: AuthConfig,
  row: { providerId: string; userId: string; idToken?: string | null | undefined },
  created: boolean,
): Promise<void> {
  const admin = auth.oidc.find((provider) => provider.id === row.providerId)?.admin;
  if (!admin) {
    if (created) await promoteFirstUser(db);
    return;
  }
  if (!row.idToken) return;
  const instanceRole = instanceRoleFromClaims(decodeJwt(row.idToken), admin);
  await db
    .update(user)
    .set({ instanceRole })
    .where(eq(user.id, UserId.parse(row.userId)));
}

export type SendAccountEmail = (to: string, email: RenderedEmail) => Promise<unknown>;

/**
 * Verification and password reset emails, on only when SMTP is configured. Then a password
 * account must verify its email before it can sign in; without SMTP, accounts start unverified
 * and nobody is asked to verify, since no email could reach them.
 */
function emailOptions(send: SendAccountEmail | undefined, passwordEnabled: boolean) {
  if (!send) return { emailAndPassword: { enabled: passwordEnabled, minPasswordLength: 10 } };
  return {
    emailAndPassword: {
      enabled: passwordEnabled,
      minPasswordLength: 10,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user: to, url }: { user: { email: string }; url: string }) => {
        await send(
          to.email,
          renderAccountEmail({
            subject: "Reset your Tail password",
            intro: "Someone asked to reset the password for your Tail account.",
            action: "Choose a new password",
            url,
            outro:
              "The link works for one hour. If you didn't ask for this, ignore this email; your password stays the same.",
          }),
        );
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 24 * 60 * 60,
      sendVerificationEmail: async ({
        user: to,
        url,
      }: {
        user: { email: string };
        url: string;
      }) => {
        await send(
          to.email,
          renderAccountEmail({
            subject: "Confirm your email for Tail",
            intro: "Confirm this email address to finish setting up your Tail account.",
            action: "Confirm my email",
            url,
            outro:
              "The link works for 24 hours. If you didn't sign up for Tail, ignore this email.",
          }),
        );
      },
    },
  };
}

export function createAuth(options: {
  config: Config;
  db: Database;
  plugins?: BetterAuthPlugin[];
  sendAccountEmail?: SendAccountEmail;
}) {
  const { config, db } = options;
  const { auth } = config;
  return betterAuth({
    appName: "Tail",
    baseURL: config.origin,
    secret: deriveKey(config.secretKey, "auth").toString("hex"),
    trustedOrigins: [config.origin],
    telemetry: { enabled: false },
    logger: { log: logAuth },
    disabledPaths: API_KEY_ROUTES,
    rateLimit: { enabled: true, storage: "database" },
    onAPIError: { errorURL: `${config.origin}/sign-in` },
    plugins: [
      apiKey({
        defaultPrefix: API_TOKEN_PREFIX,
        startingCharactersConfig: { charactersLength: API_TOKEN_PREFIX.length + 6 },
        maximumNameLength: 100,
        rateLimit: { enabled: false },
        keyExpiration: { minExpiresIn: 0, maxExpiresIn: 36_500 },
      }),
      ...(auth.oidc.length > 0 ? [genericOAuth({ config: auth.oidc.map(oidcProvider) })] : []),
      ...(options.plugins ?? []),
    ],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user, session, account, verification, apikey: apiKeys, rateLimit },
    }),
    advanced: {
      database: { generateId: false },
      ipAddress: { ipAddressHeaders: [CLIENT_ADDRESS_HEADER] },
    },
    ...emailOptions(config.mail ? options.sendAccountEmail : undefined, auth.passwordEnabled),
    account: {
      encryptOAuthTokens: true,
      accountLinking: { enabled: true, trustedProviders: [] },
    },
    user: {
      additionalFields: {
        instanceRole: { type: "string", required: false, defaultValue: "user", input: false },
      },
      validateUserInfo: ({ user: incoming, source }) => {
        if (source.action !== "create-user" || auth.allowedEmailDomains.length === 0) return;
        if (source.method === "oauth" && !incoming.emailVerified) {
          return {
            error: "email_not_verified",
            errorDescription:
              "Your identity provider did not confirm your email address, so Tail cannot check its domain.",
          };
        }
        if (!emailDomainAllowed(String(incoming.email ?? ""), auth.allowedEmailDomains)) {
          return {
            error: "email_domain_not_allowed",
            errorDescription:
              "Accounts on this Tail instance are limited to approved email domains.",
          };
        }
      },
    },
    databaseHooks: {
      account: {
        create: { after: (row) => syncInstanceRole(db, auth, row, true) },
        update: { after: (row) => syncInstanceRole(db, auth, row, false) },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Builds the actor for a browser session, reading the role from the database, not the cookie. */
export async function actorForSession(
  auth: Auth,
  db: Database,
  headers: Headers,
): Promise<{ actor: UserActor; name: string; email: string } | null> {
  const current = await auth.api.getSession({ headers });
  if (!current) return null;
  const userId = UserId.safeParse(current.user.id);
  if (!userId.success) return null;
  const [row] = await db
    .select({ id: user.id, name: user.name, email: user.email, instanceRole: user.instanceRole })
    .from(user)
    .where(eq(user.id, userId.data));
  if (!row) return null;
  return {
    actor: {
      kind: "user",
      userId: row.id,
      instanceRole: row.instanceRole,
      via: "web",
      scopes: ["read", "write"],
    },
    name: row.name,
    email: row.email,
  };
}

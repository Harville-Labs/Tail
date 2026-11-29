import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const DEV_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');

const postgresUrl = z.url().refine((value) => /^postgres(ql)?:\/\//.test(value), {
  message:
    'must be a postgres:// URL. For local development, `docker compose up -d db` starts one at postgres://tail:tail@localhost:55432/tail.',
});

const secretKey = z
  .string()
  .refine((value) => Buffer.from(value, 'base64').length === 32, {
    message:
      'must be 32 random bytes, base64-encoded. Generate one with `openssl rand -base64 32`.',
  })
  .transform((value) => Buffer.from(value, 'base64'));

const flag = z
  .enum(['true', 'false'], { message: 'must be `true` or `false`' })
  .transform((value) => value === 'true');

function list<T extends z.ZodType<string, string>>(item: T) {
  return z
    .string()
    .transform((value) => value.split(/[\s,]+/).filter(Boolean))
    .pipe(z.array(item));
}

/** Comma-separated values that may contain spaces, such as group names like "Tail Admins". */
function commaList<T extends z.ZodType<string, string>>(item: T) {
  return z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item));
}

const domain = z
  .string()
  .transform((value) => value.toLowerCase())
  .pipe(
    z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'must list bare domains, such as `example.com`'),
  );

const OidcEnv = z.strictObject({
  ISSUER: z.url(),
  CLIENT_ID: z.string().min(1),
  CLIENT_SECRET: z.string().min(1),
  NAME: z.string().min(1).optional(),
  SCOPES: list(z.string()).default(['openid', 'email', 'profile']),
  TRUST_EMAIL: flag.default(false),
  ADMIN_CLAIM: z.string().min(1).default('groups'),
  ADMIN_VALUES: commaList(z.string()).default([]),
});

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: postgresUrl.optional(),
  DATABASE_LISTEN_URL: postgresUrl.optional(),
  TEST_DATABASE_URL: postgresUrl.optional(),
  TEST_S3_ENDPOINT: z.url().optional(),
  ORIGIN: z.url().optional(),
  TAIL_SECRET_KEY: secretKey.optional(),
  SLACK_SIGNING_SECRET: z.string().min(1).optional(),
  SLACK_CLIENT_ID: z.string().min(1).optional(),
  SLACK_CLIENT_SECRET: z.string().min(1).optional(),
  SLACK_API_URL: z
    .url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL ending in /api/' })
    .refine((value) => value.endsWith('/'), 'must end with a slash, like https://slack.com/api/')
    .default('https://slack.com/api/'),
  DISCORD_APPLICATION_ID: z.string().min(1).optional(),
  DISCORD_PUBLIC_KEY: z
    .string()
    .regex(
      /^[0-9a-f]{64}$/i,
      'must be the 64-character hex public key from the Discord developer portal',
    )
    .optional(),
  DISCORD_BOT_TOKEN: z.string().min(1).optional(),
  DISCORD_API_URL: z
    .url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL ending in /api/v10/' })
    .refine(
      (value) => value.endsWith('/'),
      'must end with a slash, like https://discord.com/api/v10/',
    )
    .default('https://discord.com/api/v10/'),
  WORKER_HEALTH_PORT: z.coerce
    .number({ message: 'must be a port number, like 8080' })
    .int()
    .min(1)
    .max(65535)
    .default(8080),
  TAIL_TRUSTED_PROXY_HEADER: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'must be a header name, like x-forwarded-for')
    .optional(),
  SMTP_URL: z.url({ protocol: /^smtps?$/, error: 'must be an smtp:// or smtps:// URL' }).optional(),
  SMTP_HOST: z.string().trim().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_SECURE: flag.optional(),
  MAIL_FROM: z.string().trim().min(3).optional(),
  AUTH_PASSWORD_ENABLED: flag.default(true),
  AUTH_ALLOWED_EMAIL_DOMAINS: list(domain).default([]),
  STORAGE_DRIVER: z
    .enum(['filesystem', 's3'], { message: 'must be `filesystem` or `s3`' })
    .default('filesystem'),
  STORAGE_PATH: z
    .string()
    .refine((value) => isAbsolute(value), {
      message: 'must be an absolute path, like /data/attachments',
    })
    .optional(),
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_FORCE_PATH_STYLE: flag.default(false),
  ATTACHMENT_MAX_BYTES: z.coerce
    .number({ message: 'must be a number of bytes, like 26214400 for 25 MiB' })
    .int()
    .min(1024)
    .max(1024 ** 3)
    .default(25 * 1024 * 1024),
  OIDC_PROVIDERS: list(
    z
      .string()
      .regex(
        /^[a-z][a-z0-9]{0,31}$/,
        'must list provider ids of lowercase letters and digits, such as `keycloak,google`',
      ),
  ).default([]),
});

export type Config = {
  production: boolean;
  databaseUrl: string;
  /** A direct or session-pooled connection for LISTEN, which transaction pooling breaks. */
  listenUrl: string;
  testDatabaseUrl: string | undefined;
  testS3Endpoint: string | undefined;
  origin: string;
  secretKey: Buffer;
  slack: SlackConfig | null;
  slackApiUrl: string;
  discord: DiscordConfig | null;
  discordApiUrl: string;
  trustedProxyHeader: string | null;
  workerHealthPort: number;
  auth: AuthConfig;
  storage: StorageConfig;
  attachmentMaxBytes: number;
  mail: MailConfig | null;
};

/** SMTP settings, as nodemailer takes them. Email is off when this is null. */
export type MailConfig = {
  transport:
    | { url: string }
    | {
        host: string;
        port: number;
        secure: boolean;
        auth: { user: string; pass: string } | null;
      };
  from: string;
};

export type S3Config = {
  endpoint: string | null;
  region: string;
  bucket: string;
  credentials: { accessKeyId: string; secretAccessKey: string } | null;
  forcePathStyle: boolean;
};

export type StorageConfig = { driver: 'filesystem'; path: string } | ({ driver: 's3' } & S3Config);

export type AuthConfig = {
  passwordEnabled: boolean;
  allowedEmailDomains: string[];
  oidc: OidcProviderConfig[];
};

export type OidcProviderConfig = {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string[];
  trustEmail: boolean;
  admin: { claim: string; values: string[] } | null;
};

export type SlackConfig = { signingSecret: string; clientId: string; clientSecret: string };
export type DiscordConfig = { applicationId: string; publicKey: string; botToken: string | null };

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`);
    throw new ConfigError(`Invalid configuration:\n  ${problems.join('\n  ')}`);
  }
  const e = parsed.data;
  const slack = [e.SLACK_SIGNING_SECRET, e.SLACK_CLIENT_ID, e.SLACK_CLIENT_SECRET];
  if (slack.some(Boolean) && !slack.every(Boolean)) {
    throw new ConfigError(
      'Slack needs SLACK_SIGNING_SECRET, SLACK_CLIENT_ID, and SLACK_CLIENT_SECRET together. Set all three, or none to turn Slack off.',
    );
  }
  if (Boolean(e.DISCORD_APPLICATION_ID) !== Boolean(e.DISCORD_PUBLIC_KEY)) {
    throw new ConfigError(
      'Discord needs DISCORD_APPLICATION_ID and DISCORD_PUBLIC_KEY together. Set both, or neither to turn Discord off.',
    );
  }
  const mail = loadMail(e);
  const production = e.NODE_ENV === 'production';
  const oidc = loadOidcProviders(env, e.OIDC_PROVIDERS, production);
  if (!e.AUTH_PASSWORD_ENABLED && oidc.length === 0) {
    throw new ConfigError(
      'AUTH_PASSWORD_ENABLED=false turns off password sign-in, so OIDC_PROVIDERS must name at least one provider or nobody can sign in. See docs/self-hosting/sso.md.',
    );
  }
  if (production) {
    const missing = (['DATABASE_URL', 'ORIGIN', 'TAIL_SECRET_KEY'] as const).filter(
      (name) => e[name] === undefined,
    );
    if (missing.length > 0) {
      throw new ConfigError(
        `${missing.join(', ')} must be set in production. See docs/configuration.md.`,
      );
    }
  }
  const storage = loadStorage(e, production);
  const databaseUrl = e.DATABASE_URL ?? 'postgres://tail:tail@localhost:55432/tail';
  return {
    production,
    databaseUrl,
    listenUrl: e.DATABASE_LISTEN_URL ?? databaseUrl,
    testDatabaseUrl: e.TEST_DATABASE_URL,
    testS3Endpoint: e.TEST_S3_ENDPOINT,
    origin: e.ORIGIN ?? 'http://localhost:5173',
    secretKey: e.TAIL_SECRET_KEY ?? Buffer.from(DEV_SECRET_KEY, 'base64'),
    slack:
      e.SLACK_SIGNING_SECRET && e.SLACK_CLIENT_ID && e.SLACK_CLIENT_SECRET
        ? {
            signingSecret: e.SLACK_SIGNING_SECRET,
            clientId: e.SLACK_CLIENT_ID,
            clientSecret: e.SLACK_CLIENT_SECRET,
          }
        : null,
    slackApiUrl: e.SLACK_API_URL,
    discord:
      e.DISCORD_APPLICATION_ID && e.DISCORD_PUBLIC_KEY
        ? {
            applicationId: e.DISCORD_APPLICATION_ID,
            publicKey: e.DISCORD_PUBLIC_KEY,
            botToken: e.DISCORD_BOT_TOKEN ?? null,
          }
        : null,
    discordApiUrl: e.DISCORD_API_URL,
    trustedProxyHeader: e.TAIL_TRUSTED_PROXY_HEADER ?? null,
    workerHealthPort: e.WORKER_HEALTH_PORT,
    auth: {
      passwordEnabled: e.AUTH_PASSWORD_ENABLED,
      allowedEmailDomains: e.AUTH_ALLOWED_EMAIL_DOMAINS,
      oidc,
    },
    storage,
    attachmentMaxBytes: e.ATTACHMENT_MAX_BYTES,
    mail,
  };
}

const DEV_STORAGE_PATH = fileURLToPath(new URL('../../../.data/attachments', import.meta.url));

const S3_SETTINGS = [
  'S3_ENDPOINT',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
] as const;

function loadStorage(e: z.output<typeof Env>, production: boolean): StorageConfig {
  const s3Names = S3_SETTINGS.filter((name) => e[name] !== undefined);
  if (e.STORAGE_DRIVER === 'filesystem') {
    if (s3Names.length > 0) {
      throw new ConfigError(
        `${s3Names.join(', ')} is set, but STORAGE_DRIVER is filesystem. Set STORAGE_DRIVER=s3 to store attachments in a bucket, or remove the S3 settings.`,
      );
    }
    return {
      driver: 'filesystem',
      path: e.STORAGE_PATH ?? (production ? '/data/attachments' : DEV_STORAGE_PATH),
    };
  }
  if (e.STORAGE_PATH !== undefined) {
    throw new ConfigError(
      'STORAGE_PATH is only used by STORAGE_DRIVER=filesystem. Remove it, or switch the driver.',
    );
  }
  if (!e.S3_BUCKET) {
    throw new ConfigError('STORAGE_DRIVER=s3 needs S3_BUCKET. See docs/self-hosting/storage.md.');
  }
  if (Boolean(e.S3_ACCESS_KEY_ID) !== Boolean(e.S3_SECRET_ACCESS_KEY)) {
    throw new ConfigError(
      'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY go together. Set both, or neither to use the AWS default credential chain.',
    );
  }
  return {
    driver: 's3',
    endpoint: e.S3_ENDPOINT ?? null,
    region: e.S3_REGION,
    bucket: e.S3_BUCKET,
    credentials:
      e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY
        ? { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY }
        : null,
    forcePathStyle: e.S3_FORCE_PATH_STYLE,
  };
}

function loadMail(e: z.infer<typeof Env>): MailConfig | null {
  const parts = [e.SMTP_HOST, e.SMTP_PORT, e.SMTP_USER, e.SMTP_PASSWORD, e.SMTP_SECURE];
  if (e.SMTP_URL && parts.some((part) => part !== undefined)) {
    throw new ConfigError(
      'Set SMTP_URL or SMTP_HOST with SMTP_PORT, SMTP_USER, SMTP_PASSWORD, and SMTP_SECURE, not both. See docs/self-hosting/email.md.',
    );
  }
  if (!e.SMTP_HOST && parts.some((part) => part !== undefined)) {
    throw new ConfigError('SMTP_PORT, SMTP_USER, SMTP_PASSWORD, and SMTP_SECURE need SMTP_HOST.');
  }
  if (Boolean(e.SMTP_USER) !== Boolean(e.SMTP_PASSWORD)) {
    throw new ConfigError('SMTP_USER and SMTP_PASSWORD go together. Set both, or neither.');
  }
  const from = e.MAIL_FROM;
  const configured = Boolean(e.SMTP_URL || e.SMTP_HOST);
  if (configured && !from) {
    throw new ConfigError(
      'MAIL_FROM must be set when SMTP is configured, like `Tail <tail@example.com>`.',
    );
  }
  if (!configured && from) {
    throw new ConfigError(
      'MAIL_FROM is set but no SMTP server is. Set SMTP_URL or SMTP_HOST, or remove MAIL_FROM.',
    );
  }
  if (!from) return null;
  if (e.SMTP_URL) return { transport: { url: e.SMTP_URL }, from };
  if (!e.SMTP_HOST) return null;
  const secure = e.SMTP_SECURE ?? e.SMTP_PORT === 465;
  return {
    transport: {
      host: e.SMTP_HOST,
      port: e.SMTP_PORT ?? (secure ? 465 : 587),
      secure,
      auth: e.SMTP_USER && e.SMTP_PASSWORD ? { user: e.SMTP_USER, pass: e.SMTP_PASSWORD } : null,
    },
    from,
  };
}

function loadOidcProviders(
  env: Record<string, string | undefined>,
  ids: string[],
  production: boolean,
): OidcProviderConfig[] {
  if (new Set(ids).size !== ids.length) {
    throw new ConfigError(
      'OIDC_PROVIDERS lists a provider id twice. Give each provider its own id.',
    );
  }
  const prefixes = ids.map((id) => `OIDC_${id.toUpperCase()}_`);
  const stray = Object.keys(env).find(
    (name) =>
      name.startsWith('OIDC_') &&
      name !== 'OIDC_PROVIDERS' &&
      !prefixes.some((prefix) => name.startsWith(prefix)),
  );
  if (stray) {
    throw new ConfigError(
      `${stray} is set, but its provider is not listed in OIDC_PROVIDERS. Add the provider id to OIDC_PROVIDERS or remove the variable.`,
    );
  }
  return ids.map((id, index) => {
    const prefix = prefixes[index] ?? '';
    const fields = Object.fromEntries(
      Object.entries(env)
        .filter(([name]) => name.startsWith(prefix))
        .map(([name, value]) => [name.slice(prefix.length), value]),
    );
    const parsed = OidcEnv.safeParse(fields);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((issue) =>
        issue.code === 'unrecognized_keys'
          ? `${issue.keys.map((name) => prefix + name).join(', ')} is not a provider setting`
          : `${prefix}${issue.path.join('.')} ${issue.message}`,
      );
      throw new ConfigError(
        `Invalid OIDC provider "${id}":\n  ${problems.join('\n  ')}\nSee docs/self-hosting/sso.md.`,
      );
    }
    const p = parsed.data;
    const issuer = p.ISSUER.replace(/\/+$/, '');
    const url = new URL(issuer);
    if (production && url.protocol !== 'https:' && url.hostname !== 'localhost') {
      throw new ConfigError(`${prefix}ISSUER must be an https:// URL in production.`);
    }
    return {
      id,
      name: p.NAME ?? id,
      issuer,
      clientId: p.CLIENT_ID,
      clientSecret: p.CLIENT_SECRET,
      scopes: p.SCOPES,
      trustEmail: p.TRUST_EMAIL,
      admin: p.ADMIN_VALUES.length > 0 ? { claim: p.ADMIN_CLAIM, values: p.ADMIN_VALUES } : null,
    };
  });
}

let cached: Config | undefined;

export function getConfig(): Config {
  cached ??= loadConfig(process.env);
  return cached;
}

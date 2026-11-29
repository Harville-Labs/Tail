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

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: postgresUrl.optional(),
  TEST_DATABASE_URL: postgresUrl.optional(),
  ORIGIN: z.url().optional(),
  TAIL_SECRET_KEY: secretKey.optional(),
  SLACK_SIGNING_SECRET: z.string().min(1).optional(),
  SLACK_CLIENT_ID: z.string().min(1).optional(),
  SLACK_CLIENT_SECRET: z.string().min(1).optional(),
  DISCORD_APPLICATION_ID: z.string().min(1).optional(),
  DISCORD_PUBLIC_KEY: z
    .string()
    .regex(
      /^[0-9a-f]{64}$/i,
      'must be the 64-character hex public key from the Discord developer portal',
    )
    .optional(),
  DISCORD_BOT_TOKEN: z.string().min(1).optional(),
  TAIL_TRUSTED_PROXY_HEADER: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'must be a header name, like x-forwarded-for')
    .optional(),
});

export type Config = {
  production: boolean;
  databaseUrl: string;
  testDatabaseUrl: string | undefined;
  origin: string;
  secretKey: Buffer;
  slack: SlackConfig | null;
  discord: DiscordConfig | null;
  trustedProxyHeader: string | null;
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
  const production = e.NODE_ENV === 'production';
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
  return {
    production,
    databaseUrl: e.DATABASE_URL ?? 'postgres://tail:tail@localhost:55432/tail',
    testDatabaseUrl: e.TEST_DATABASE_URL,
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
    discord:
      e.DISCORD_APPLICATION_ID && e.DISCORD_PUBLIC_KEY
        ? {
            applicationId: e.DISCORD_APPLICATION_ID,
            publicKey: e.DISCORD_PUBLIC_KEY,
            botToken: e.DISCORD_BOT_TOKEN ?? null,
          }
        : null,
    trustedProxyHeader: e.TAIL_TRUSTED_PROXY_HEADER ?? null,
  };
}

let cached: Config | undefined;

export function getConfig(): Config {
  cached ??= loadConfig(process.env);
  return cached;
}

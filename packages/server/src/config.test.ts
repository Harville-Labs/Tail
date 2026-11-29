import { describe, expect, test } from 'bun:test';
import { ConfigError, loadConfig } from './config.ts';

const key = Buffer.alloc(32, 1).toString('base64');

describe('loadConfig', () => {
  test('development has working defaults', () => {
    const config = loadConfig({});
    expect(config.production).toBe(false);
    expect(config.databaseUrl).toStartWith('postgres://');
    expect(config.secretKey.length).toBe(32);
    expect(config.slack).toBeNull();
    expect(config.discord).toBeNull();
  });

  test('production refuses to start without its required settings', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(
      'DATABASE_URL, ORIGIN, TAIL_SECRET_KEY must be set in production',
    );
    const config = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@db/tail',
      ORIGIN: 'https://tail.example.com',
      TAIL_SECRET_KEY: key,
    });
    expect(config.origin).toBe('https://tail.example.com');
  });

  test('live updates listen on DATABASE_URL unless DATABASE_LISTEN_URL names another', () => {
    const url = 'postgres://u:p@pgbouncer/tail';
    expect(loadConfig({ DATABASE_URL: url }).listenUrl).toBe(url);
    const direct = 'postgres://u:p@db/tail';
    expect(loadConfig({ DATABASE_URL: url, DATABASE_LISTEN_URL: direct }).listenUrl).toBe(direct);
    expect(() => loadConfig({ DATABASE_LISTEN_URL: 'mysql://db' })).toThrow('DATABASE_LISTEN_URL');
  });

  test('rejects a non-postgres database URL and a short secret key with a fix', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://db' })).toThrow('docker compose up -d db');
    expect(() => loadConfig({ TAIL_SECRET_KEY: 'c2hvcnQ=' })).toThrow('openssl rand -base64 32');
  });

  test('Slack and Discord turn on only when their settings are complete', () => {
    expect(() => loadConfig({ SLACK_CLIENT_ID: 'x' })).toThrow(ConfigError);
    expect(() => loadConfig({ DISCORD_APPLICATION_ID: '1' })).toThrow(ConfigError);
    const config = loadConfig({
      SLACK_SIGNING_SECRET: 's',
      SLACK_CLIENT_ID: 'c',
      SLACK_CLIENT_SECRET: 'cs',
      DISCORD_APPLICATION_ID: '1',
      DISCORD_PUBLIC_KEY: 'ab'.repeat(32),
    });
    expect(config.slack).toEqual({ signingSecret: 's', clientId: 'c', clientSecret: 'cs' });
    expect(config.discord).toEqual({
      applicationId: '1',
      publicKey: 'ab'.repeat(32),
      botToken: null,
    });
    expect(config.discordApiUrl).toBe('https://discord.com/api/v10/');
    expect(() => loadConfig({ DISCORD_API_URL: 'https://discord.com/api/v10' })).toThrow(
      'must end with a slash',
    );
  });

  test('email is off by default and turns on with an SMTP URL or host plus MAIL_FROM', () => {
    expect(loadConfig({}).mail).toBeNull();
    expect(
      loadConfig({ SMTP_URL: 'smtp://mailpit:1025', MAIL_FROM: 'Tail <tail@example.com>' }).mail,
    ).toEqual({ transport: { url: 'smtp://mailpit:1025' }, from: 'Tail <tail@example.com>' });
    expect(
      loadConfig({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '465',
        SMTP_USER: 'tail',
        SMTP_PASSWORD: 'secret',
        MAIL_FROM: 'tail@example.com',
      }).mail,
    ).toEqual({
      transport: {
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        auth: { user: 'tail', pass: 'secret' },
      },
      from: 'tail@example.com',
    });
    expect(
      loadConfig({ SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@b.co' }).mail?.transport,
    ).toEqual({ host: 'smtp.example.com', port: 587, secure: false, auth: null });
  });

  test('incomplete or conflicting SMTP settings are refused with the variable to fix', () => {
    expect(() => loadConfig({ SMTP_URL: 'smtp://x:25' })).toThrow('MAIL_FROM must be set');
    expect(() => loadConfig({ MAIL_FROM: 'a@b.co' })).toThrow('no SMTP server');
    expect(() =>
      loadConfig({ SMTP_URL: 'smtp://x:25', SMTP_HOST: 'x', MAIL_FROM: 'a@b.co' }),
    ).toThrow('not both');
    expect(() => loadConfig({ SMTP_PORT: '25', MAIL_FROM: 'a@b.co' })).toThrow('need SMTP_HOST');
    expect(() => loadConfig({ SMTP_HOST: 'x', SMTP_USER: 'u', MAIL_FROM: 'a@b.co' })).toThrow(
      'go together',
    );
    expect(() => loadConfig({ SMTP_URL: 'http://x', MAIL_FROM: 'a@b.co' })).toThrow('smtp://');
  });

  test('the trusted proxy header is off unless named, and must be a header name', () => {
    expect(loadConfig({}).trustedProxyHeader).toBeNull();
    expect(loadConfig({ TAIL_TRUSTED_PROXY_HEADER: 'X-Forwarded-For' }).trustedProxyHeader).toBe(
      'x-forwarded-for',
    );
    expect(() => loadConfig({ TAIL_TRUSTED_PROXY_HEADER: 'x forwarded' })).toThrow(
      'must be a header name',
    );
  });

  test('the worker health port defaults to 8080 and must be a port number', () => {
    expect(loadConfig({}).workerHealthPort).toBe(8080);
    expect(loadConfig({ WORKER_HEALTH_PORT: '9090' }).workerHealthPort).toBe(9090);
    expect(() => loadConfig({ WORKER_HEALTH_PORT: '70000' })).toThrow('WORKER_HEALTH_PORT');
  });

  test('password sign-in is on and no OIDC provider is configured by default', () => {
    expect(loadConfig({}).auth).toEqual({
      passwordEnabled: true,
      allowedEmailDomains: [],
      oidc: [],
    });
  });

  test('OIDC providers are read from OIDC_PROVIDERS and their prefixed variables', () => {
    const config = loadConfig({
      OIDC_PROVIDERS: 'keycloak, google',
      OIDC_KEYCLOAK_NAME: 'Company SSO',
      OIDC_KEYCLOAK_ISSUER: 'https://sso.example.com/realms/tail/',
      OIDC_KEYCLOAK_CLIENT_ID: 'tail',
      OIDC_KEYCLOAK_CLIENT_SECRET: 'kc-secret',
      OIDC_KEYCLOAK_ADMIN_VALUES: 'tail-admins,ops',
      OIDC_GOOGLE_ISSUER: 'https://accounts.google.com',
      OIDC_GOOGLE_CLIENT_ID: 'g',
      OIDC_GOOGLE_CLIENT_SECRET: 'g-secret',
      OIDC_GOOGLE_SCOPES: 'openid email',
      OIDC_GOOGLE_TRUST_EMAIL: 'true',
      AUTH_PASSWORD_ENABLED: 'false',
      AUTH_ALLOWED_EMAIL_DOMAINS: 'Example.com, example.org',
    });
    expect(config.auth.passwordEnabled).toBe(false);
    expect(config.auth.allowedEmailDomains).toEqual(['example.com', 'example.org']);
    expect(config.auth.oidc).toEqual([
      {
        id: 'keycloak',
        name: 'Company SSO',
        issuer: 'https://sso.example.com/realms/tail',
        clientId: 'tail',
        clientSecret: 'kc-secret',
        scopes: ['openid', 'email', 'profile'],
        trustEmail: false,
        admin: { claim: 'groups', values: ['tail-admins', 'ops'] },
      },
      {
        id: 'google',
        name: 'google',
        issuer: 'https://accounts.google.com',
        clientId: 'g',
        clientSecret: 'g-secret',
        scopes: ['openid', 'email'],
        trustEmail: true,
        admin: null,
      },
    ]);
  });

  test('OIDC settings that cannot work are refused with the variable to fix', () => {
    expect(() => loadConfig({ AUTH_PASSWORD_ENABLED: 'false' })).toThrow('OIDC_PROVIDERS');
    expect(() => loadConfig({ AUTH_PASSWORD_ENABLED: 'no' })).toThrow('`true` or `false`');
    expect(() => loadConfig({ OIDC_PROVIDERS: 'Key-Cloak' })).toThrow('lowercase letters');
    expect(() => loadConfig({ OIDC_PROVIDERS: 'kc' })).toThrow('OIDC_KC_ISSUER');
    expect(() =>
      loadConfig({
        OIDC_PROVIDERS: 'kc',
        OIDC_KC_ISSUER: 'https://sso.example.com',
        OIDC_KC_CLIENT_ID: 'tail',
        OIDC_KC_CLIENT_SECRET: 's',
        OIDC_KC_ISUER: 'typo',
      }),
    ).toThrow('OIDC_KC_ISUER');
    expect(() => loadConfig({ OIDC_OKTA_CLIENT_ID: 'x' })).toThrow(
      'OIDC_OKTA_CLIENT_ID is set, but its provider is not listed in OIDC_PROVIDERS',
    );
    expect(() => loadConfig({ AUTH_ALLOWED_EMAIL_DOMAINS: '@example.com' })).toThrow(
      'bare domains',
    );
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://u:p@db/tail',
        ORIGIN: 'https://tail.example.com',
        TAIL_SECRET_KEY: key,
        OIDC_PROVIDERS: 'kc',
        OIDC_KC_ISSUER: 'http://sso.example.com',
        OIDC_KC_CLIENT_ID: 'tail',
        OIDC_KC_CLIENT_SECRET: 's',
      }),
    ).toThrow('OIDC_KC_ISSUER must be an https:// URL in production');
  });

  test('attachments default to the filesystem driver with a 25 MiB cap', () => {
    const config = loadConfig({});
    expect(config.storage.driver).toBe('filesystem');
    expect(config.attachmentMaxBytes).toBe(25 * 1024 * 1024);
    expect(loadConfig({ ATTACHMENT_MAX_BYTES: '1048576' }).attachmentMaxBytes).toBe(1048576);
    expect(() => loadConfig({ STORAGE_PATH: 'data' })).toThrow('must be an absolute path');
  });

  test('the s3 driver needs a bucket and both keys or neither', () => {
    expect(() => loadConfig({ STORAGE_DRIVER: 's3' })).toThrow('needs S3_BUCKET');
    expect(() =>
      loadConfig({ STORAGE_DRIVER: 's3', S3_BUCKET: 'tail', S3_ACCESS_KEY_ID: 'k' }),
    ).toThrow('go together');
    expect(() => loadConfig({ S3_BUCKET: 'tail' })).toThrow('Set STORAGE_DRIVER=s3');
    const config = loadConfig({
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'http://garage:3900',
      S3_BUCKET: 'tail',
      S3_ACCESS_KEY_ID: 'k',
      S3_SECRET_ACCESS_KEY: 's',
      S3_FORCE_PATH_STYLE: 'true',
    });
    expect(config.storage).toEqual({
      driver: 's3',
      endpoint: 'http://garage:3900',
      region: 'us-east-1',
      bucket: 'tail',
      credentials: { accessKeyId: 'k', secretAccessKey: 's' },
      forcePathStyle: true,
    });
  });
});

test('admin values are split on commas only, so group names may contain spaces', () => {
  const config = loadConfig({
    OIDC_PROVIDERS: 'authentik',
    OIDC_AUTHENTIK_ISSUER: 'https://auth.example.com/application/o/tail/',
    OIDC_AUTHENTIK_CLIENT_ID: 'tail',
    OIDC_AUTHENTIK_CLIENT_SECRET: 'secret',
    OIDC_AUTHENTIK_ADMIN_VALUES: 'Tail Admins, authentik Admins,',
  });
  expect(config.auth.oidc[0]?.admin?.values).toEqual(['Tail Admins', 'authentik Admins']);
});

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
});

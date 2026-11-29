import { describe, expect, test } from 'bun:test';
import { CLIENT_ADDRESS_HEADER, createAuth, loadConfig } from '@tail/server';
import { testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { clientAddress, stampClientAddress } from './client-address.ts';

const direct = () => '10.0.0.1';

function stamped(init: Record<string, string>, header: string | null): string | null {
  const headers = new Headers(init);
  stampClientAddress(headers, header, direct);
  return headers.get(CLIENT_ADDRESS_HEADER);
}

describe('clientAddress', () => {
  test('uses the socket address when no proxy header is trusted', () => {
    const headers = new Headers({ 'x-forwarded-for': '203.0.113.9' });
    expect(clientAddress(headers, null, direct)).toBe('10.0.0.1');
  });

  test('takes the entry the trusted proxy appended, not ones the client sent', () => {
    const headers = new Headers({ 'x-forwarded-for': '198.51.100.7, 203.0.113.9' });
    expect(clientAddress(headers, 'x-forwarded-for', direct)).toBe('203.0.113.9');
  });

  test('falls back to the socket address when the trusted header is missing', () => {
    expect(clientAddress(new Headers(), 'x-real-ip', direct)).toBe('10.0.0.1');
  });

  test('ignores x-forwarded-for when the operator trusts a different header', () => {
    const headers = new Headers({ 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '198.51.100.4' });
    expect(clientAddress(headers, 'x-real-ip', direct)).toBe('198.51.100.4');
  });
});

describe('stampClientAddress', () => {
  test('replaces a client-sent copy with the socket address when no proxy is trusted', () => {
    const spoofed = { 'x-forwarded-for': '203.0.113.9', [CLIENT_ADDRESS_HEADER]: '203.0.113.10' };
    expect(stamped(spoofed, null)).toBe('10.0.0.1');
  });

  test('replaces a client-sent copy with the trusted proxy header’s last entry', () => {
    const headers = {
      'x-forwarded-for': '203.0.113.9',
      'x-real-ip': '198.51.100.4',
      [CLIENT_ADDRESS_HEADER]: '203.0.113.10',
    };
    expect(stamped(headers, 'x-real-ip')).toBe('198.51.100.4');
  });
});

describe.skipIf(!testDatabaseUrl)('sign-in rate limit', () => {
  const t = useTestDatabase();

  test('a spoofed x-forwarded-for does not move a client to a fresh bucket', async () => {
    const config = loadConfig({});
    const auth = createAuth({ config, db: t().db });
    const signIn = async (i: number, socket: string) => {
      const headers = new Headers({
        'content-type': 'application/json',
        origin: config.origin,
        'x-forwarded-for': `203.0.113.${i}`,
        [CLIENT_ADDRESS_HEADER]: `198.51.100.${i}`,
      });
      stampClientAddress(headers, config.trustedProxyHeader, () => socket);
      const response = await auth.handler(
        new Request(`${config.origin}/api/auth/sign-in/email`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ email: 'nobody@example.test', password: 'wrong password' }),
        }),
      );
      return response.status;
    };
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push(await signIn(i, '10.0.0.1'));
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect(await signIn(4, '10.0.0.2')).toBe(401);
  });
});

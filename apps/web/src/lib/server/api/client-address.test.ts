import { describe, expect, test } from 'bun:test';
import { clientAddress } from './client-address.ts';

const direct = () => '10.0.0.1';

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
});

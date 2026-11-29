import { describe, expect, test } from 'bun:test';
import { bearerToken } from './bearer.ts';

function withAuth(value?: string): Request {
  return new Request('http://tail.test/', value ? { headers: { authorization: value } } : {});
}

describe('bearerToken', () => {
  test('reads the token from a Bearer header, whatever the scheme case', () => {
    expect(bearerToken(withAuth('Bearer tail_pat_abc'))).toBe('tail_pat_abc');
    expect(bearerToken(withAuth('bearer  tail_pat_abc '))).toBe('tail_pat_abc');
  });

  test('returns null for a missing header, another scheme, or an empty token', () => {
    expect(bearerToken(withAuth())).toBeNull();
    expect(bearerToken(withAuth('Basic dXNlcjpwYXNz'))).toBeNull();
    expect(bearerToken(withAuth('Bearer'))).toBeNull();
    expect(bearerToken(withAuth('Bearer a b'))).toBeNull();
  });
});

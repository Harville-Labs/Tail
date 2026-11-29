import { describe, expect, test } from 'bun:test';
import { createSecretBox, deriveKey, hashToken, randomToken, SecretBoxError } from './crypto.ts';

const key = Buffer.alloc(32, 9);

describe('secret box', () => {
  test('opens what it sealed, with a fresh nonce each time', () => {
    const box = createSecretBox(key);
    const a = box.seal('ghp_secret');
    const b = box.seal('ghp_secret');
    expect(a).not.toBe(b);
    expect(a).not.toContain('ghp_secret');
    expect(box.open(a)).toBe('ghp_secret');
  });

  test('refuses a different key, a tampered ciphertext, and garbage', () => {
    const sealed = createSecretBox(key).seal('secret');
    expect(() => createSecretBox(Buffer.alloc(32, 1)).open(sealed)).toThrow('TAIL_SECRET_KEY');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => createSecretBox(key).open(parts.join('.'))).toThrow(SecretBoxError);
    expect(() => createSecretBox(key).open('nope')).toThrow('malformed');
    expect(() => createSecretBox(Buffer.alloc(16))).toThrow('32 bytes');
  });
});

describe('tokens', () => {
  test('hashes are SHA-256 hex and random tokens carry their prefix', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    const token = randomToken('tail_pat_', 32);
    expect(token).toMatch(/^tail_pat_[A-Za-z0-9_-]{43}$/);
  });

  test('derived keys differ by purpose', () => {
    expect(deriveKey(key, 'auth').equals(deriveKey(key, 'other'))).toBe(false);
    expect(deriveKey(key, 'auth').length).toBe(32);
  });
});

import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { createSecretBox, createSigner, deriveKey, randomToken, SecretBoxError } from './crypto.ts';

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
  test('random tokens carry their prefix', () => {
    const token = randomToken('tail_pk_', 32);
    expect(token).toMatch(/^tail_pk_[A-Za-z0-9_-]{43}$/);
  });

  test('derived keys differ by purpose', () => {
    expect(deriveKey(key, 'auth').equals(deriveKey(key, 'other'))).toBe(false);
    expect(deriveKey(key, 'auth').length).toBe(32);
  });
});

describe('signer', () => {
  const signer = createSigner(key);
  const Data = z.object({ user: z.string() });

  test('verifies its own token for the same purpose until it expires', () => {
    const token = signer.sign('link', { user: 'U1' }, 1000, 0);
    expect(signer.verify('link', token, Data, 999)).toEqual({ user: 'U1' });
    expect(signer.verify('link', token, Data, 1001)).toBeNull();
    expect(signer.verify('oauth', token, Data, 0)).toBeNull();
  });

  test('refuses a token from another key, an edited body, or the wrong shape', () => {
    const token = signer.sign('link', { user: 'U1' }, 1000, 0);
    expect(createSigner(Buffer.alloc(32, 1)).verify('link', token, Data, 0)).toBeNull();
    const [, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ data: { user: 'U2' }, exp: 1000 }));
    expect(
      signer.verify('link', `${forged.toString('base64url')}.${signature}`, Data, 0),
    ).toBeNull();
    expect(signer.verify('link', signer.sign('link', { id: 1 }, 1000, 0), Data, 0)).toBeNull();
    expect(signer.verify('link', 'garbage', Data, 0)).toBeNull();
  });
});

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { z } from 'zod';

const VERSION = 'v1';

export class SecretBoxError extends Error {
  override name = 'SecretBoxError';
}

export type SecretBox = {
  seal(plaintext: string): string;
  open(sealed: string): string;
};

export function createSecretBox(key: Buffer): SecretBox {
  if (key.length !== 32) throw new SecretBoxError('The secret key must be 32 bytes.');
  return {
    seal(plaintext) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [VERSION, ...[iv, tag, ciphertext].map((part) => part.toString('base64url'))].join(
        '.',
      );
    },
    open(sealed) {
      const [version, iv, tag, ciphertext] = sealed.split('.');
      if (version !== VERSION || !iv || !tag || !ciphertext) {
        throw new SecretBoxError('The sealed secret is malformed.');
      }
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
        decipher.setAuthTag(Buffer.from(tag, 'base64url'));
        return Buffer.concat([
          decipher.update(Buffer.from(ciphertext, 'base64url')),
          decipher.final(),
        ]).toString('utf8');
      } catch (cause) {
        throw new SecretBoxError(
          'The sealed secret could not be decrypted. TAIL_SECRET_KEY may have changed since it was stored.',
          { cause },
        );
      }
    },
  };
}

export function deriveKey(key: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), `tail/${purpose}`, 32));
}

export function randomToken(prefix: string, bytes: number): string {
  return `${prefix}${randomBytes(bytes).toString('base64url')}`;
}

/** Signs short-lived values that travel through a browser or a third party, like OAuth state. */
export type Signer = {
  sign(purpose: string, data: unknown, ttlMs: number, now?: number): string;
  verify<S extends z.ZodType>(
    purpose: string,
    token: string,
    schema: S,
    now?: number,
  ): z.output<S> | null;
};

export function createSigner(key: Buffer): Signer {
  const mac = (purpose: string, body: string) =>
    createHmac('sha256', key).update(`${purpose}\n${body}`).digest();
  return {
    sign(purpose, data, ttlMs, now = Date.now()) {
      const body = Buffer.from(JSON.stringify({ data, exp: now + ttlMs })).toString('base64url');
      return `${body}.${mac(purpose, body).toString('base64url')}`;
    },
    verify(purpose, token, schema, now = Date.now()) {
      const [body, signature, extra] = token.split('.');
      if (!body || !signature || extra !== undefined) return null;
      const expected = mac(purpose, body);
      const given = Buffer.from(signature, 'base64url');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      } catch {
        return null;
      }
      const envelope = parsed as { data?: unknown; exp?: unknown };
      if (typeof envelope.exp !== 'number' || envelope.exp < now) return null;
      const result = schema.safeParse(envelope.data);
      return result.success ? result.data : null;
    },
  };
}

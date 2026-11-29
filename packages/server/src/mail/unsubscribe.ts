import { UserId } from '@tail/domain';
import { z } from 'zod';
import { createSigner, deriveKey } from '../crypto.ts';

const PURPOSE = 'email-unsubscribe';
const TEN_YEARS = 10 * 365 * 24 * 60 * 60 * 1000;
const Payload = z.object({ userId: UserId });

/** Signs and reads the token in every alert's one-click unsubscribe link. */
export function unsubscribeTokens(secretKey: Buffer) {
  const signer = createSigner(deriveKey(secretKey, PURPOSE));
  return {
    sign: (userId: UserId) => signer.sign(PURPOSE, { userId }, TEN_YEARS),
    read: (token: string): UserId | null => signer.verify(PURPOSE, token, Payload)?.userId ?? null,
  };
}

export function unsubscribeUrl(origin: string, token: string): string {
  return `${origin}/email/unsubscribe?token=${encodeURIComponent(token)}`;
}

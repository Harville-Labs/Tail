import { createPublicKey, type KeyObject, verify } from 'node:crypto';

export const DISCORD_REPLAY_WINDOW_SECONDS = 5 * 60;

/** Builds the verifier once per public key; importing the key is the slow part. */
export function discordVerifier(publicKeyHex: string) {
  const key: KeyObject = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKeyHex, 'hex').toString('base64url') },
    format: 'jwk',
  });

  /**
   * Checks Discord's Ed25519 signature over `timestamp + body` with `node:crypto`, and refuses
   * timestamps more than five minutes from now.
   */
  return (input: { headers: Headers; rawBody: string; nowSeconds?: number }): boolean => {
    const signature = input.headers.get('x-signature-ed25519');
    const timestamp = input.headers.get('x-signature-timestamp');
    if (!signature || !timestamp || !/^\d+$/.test(timestamp)) return false;
    if (!/^[0-9a-f]{128}$/i.test(signature)) return false;
    const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
    if (Math.abs(now - Number(timestamp)) > DISCORD_REPLAY_WINDOW_SECONDS) return false;
    return verify(null, Buffer.from(timestamp + input.rawBody), key, Buffer.from(signature, 'hex'));
  };
}

export type DiscordVerifier = ReturnType<typeof discordVerifier>;

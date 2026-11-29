import { createHmac, timingSafeEqual } from 'node:crypto';

export const SLACK_REPLAY_WINDOW_SECONDS = 5 * 60;

/**
 * Checks Slack's v0 request signature: HMAC-SHA256 of `v0:{timestamp}:{body}` with the signing
 * secret, compared in constant time, and refuses timestamps more than five minutes from now.
 * Hand-rolled with node:crypto because the only maintained helper ships inside Bolt.
 */
export function verifySlackRequest(input: {
  signingSecret: string;
  headers: Headers;
  rawBody: string;
  nowSeconds?: number;
}): boolean {
  const timestamp = input.headers.get('x-slack-request-timestamp');
  const signature = input.headers.get('x-slack-signature');
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > SLACK_REPLAY_WINDOW_SECONDS) return false;
  const expected = `v0=${createHmac('sha256', input.signingSecret)
    .update(`v0:${timestamp}:${input.rawBody}`)
    .digest('hex')}`;
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

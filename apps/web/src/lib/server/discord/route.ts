import { error, type RequestHandler } from '@sveltejs/kit';
import { type DiscordVerifier, discordVerifier } from '@tail/server';
import { runtime } from '../runtime.ts';
import { discordInteraction } from './handlers.ts';

const MAX_BODY_BYTES = 1024 * 1024;
const TOO_LARGE = 'The Discord request is larger than 1 MiB.';

export const DISCORD_OFF =
  'Discord is not configured on this Tail server. Set DISCORD_APPLICATION_ID and DISCORD_PUBLIC_KEY; see docs/integrations/discord.md.';

let verifier: { publicKey: string; verify: DiscordVerifier } | undefined;

/** `POST /integrations/discord/interactions`, or a 404 when Discord is off. */
export const discordEndpoint: RequestHandler = async ({ request }) => {
  const rt = await runtime();
  const discord = rt.config.discord;
  if (!discord) error(404, DISCORD_OFF);
  if (verifier?.publicKey !== discord.publicKey) {
    verifier = { publicKey: discord.publicKey, verify: discordVerifier(discord.publicKey) };
  }
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) error(413, TOO_LARGE);
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) error(413, TOO_LARGE);
  return discordInteraction(
    { headers: request.headers, rawBody },
    {
      services: rt.services,
      signer: rt.signer,
      origin: rt.config.origin,
      applicationId: discord.applicationId,
      verify: verifier.verify,
    },
  );
};

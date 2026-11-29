import { z } from 'zod';

export const DISCORD_COMMAND_NAME = 'tail';

/** The `/tail` slash command. `registerDiscordCommands` installs it; Discord stores it. */
export const TAIL_COMMAND = {
  name: DISCORD_COMMAND_NAME,
  type: 1,
  description: 'Create a Tail issue',
  contexts: [0, 1],
  integration_types: [0],
  options: [
    {
      type: 3,
      name: 'project',
      description: 'The Tail project to file the issue in',
      required: true,
      autocomplete: true,
    },
    {
      type: 3,
      name: 'title',
      description: 'The issue title; you can edit it in the form',
      required: false,
      max_length: 256,
    },
  ],
} as const;

const Registered = z.array(z.object({ id: z.string(), name: z.string() }));

/** Replaces the application's global commands with `/tail`. Returns the registered names. */
export async function registerDiscordCommands(options: {
  applicationId: string;
  botToken: string;
  apiUrl: string;
  fetch: typeof fetch;
}): Promise<string[]> {
  const url = new URL(
    `applications/${encodeURIComponent(options.applicationId)}/commands`,
    options.apiUrl,
  );
  const response = await options.fetch(url, {
    method: 'PUT',
    headers: {
      authorization: `Bot ${options.botToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify([TAIL_COMMAND]),
  });
  if (!response.ok) {
    throw new Error(
      `Discord refused the command registration with ${response.status}. Check DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in the Discord developer portal.`,
    );
  }
  return Registered.parse(await response.json()).map((command) => command.name);
}

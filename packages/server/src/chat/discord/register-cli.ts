import { getConfig } from "../../config.ts";
import { registerDiscordCommands } from "./commands.ts";

const config = getConfig();
if (!config.discord?.botToken) {
  console.error(
    "Registering /tail needs DISCORD_APPLICATION_ID, DISCORD_PUBLIC_KEY, and DISCORD_BOT_TOKEN. See docs/integrations/discord.md.",
  );
  process.exit(1);
}
const names = await registerDiscordCommands({
  applicationId: config.discord.applicationId,
  botToken: config.discord.botToken,
  apiUrl: config.discordApiUrl,
  fetch: globalThis.fetch,
});
console.info(
  `Registered ${names.map((name) => `/${name}`).join(", ")} for application ${config.discord.applicationId}.`,
);

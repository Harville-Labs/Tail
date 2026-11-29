# Discord

Tail works with Discord in two independent ways:

- **Channel notifications.** Tail posts a message to a Discord channel through the channel's webhook when an issue arrives. Each issue gets one message per channel, and Tail edits that message as the issue changes. When feedback from a website form is synced to GitHub or GitLab, the same message gains a link to that issue. How this works is in [ADR 0003](../adr/0003-chat-notifications-render-from-state.md). Notifications need no Discord application.
- **The `/tail` slash command.** People file Tail issues from Discord as their own Tail account. This needs a Discord application that you create, so Discord only ever talks to your Tail server.

## Add a notification channel

You need the owner or maintainer role in the Tail project.

1. In Discord, open the channel's settings, then **Integrations → Webhooks → New Webhook**. Name it, then choose **Copy Webhook URL**.
2. In Tail, open the project, then **Settings → Notifications** (`/projects/<KEY>/settings/notifications`).
3. Under **Add a Discord channel**, paste the URL into **Webhook URL**.
4. Under **Post a message when**, choose the events that start a new message in this channel:
   - **Feedback arrives from a form**: an issue created through the [intake endpoint](../api.md#intake).
   - **Any other issue is created**: from the web app, the API, MCP, Slack, Discord, or sync.
   - **An issue changes status**.
   - **An issue is linked to GitHub**: when sync creates or imports the linked GitHub or GitLab issue.
5. Choose **Add Discord channel**.

Tail accepts only webhook URLs on `discord.com`, `discordapp.com`, `canary.discord.com`, and `ptb.discord.com`. It stores the URL encrypted with `TAIL_SECRET_KEY`, because the URL contains the webhook's token. The settings page shows the channel by its webhook id.

Whatever the events, a channel's existing message is always edited to show the issue's current title, status, type, and linked GitHub or GitLab issues and pull requests. The message never shows the reporter's email; feedback is shown as "via feedback form". Every message is sent with mentions turned off, so an issue titled `@everyone` pings nobody.

If someone deletes the message in Discord, the next change to the issue posts a new one.

## Set up the `/tail` command

### 1. Create the Discord application

1. Go to the [Discord developer portal](https://discord.com/developers/applications) and choose **New Application**.
2. On **General Information**, copy the **Application ID** and the **Public Key**.
3. Set **Interactions Endpoint URL** to `https://<tail>/integrations/discord/interactions`, with the host of your Tail `ORIGIN`. Discord sends a signed test request when you save. Tail must already have the variables from step 2 below, or Discord refuses the URL.
4. On **Bot**, choose **Reset Token** and copy the token. Tail uses it only to register the command.
5. On **Installation**, under **Guild Install**, add the `applications.commands` scope. Open the install link and add the application to your server.

### 2. Configure Tail

Set these variables on the web process, then restart it:

```sh
DISCORD_APPLICATION_ID=...   # General Information → Application ID
DISCORD_PUBLIC_KEY=...       # General Information → Public Key
```

With either one unset, `/integrations/discord/interactions` answers `404`. See [configuration.md](../configuration.md).

Tail checks the Ed25519 signature of every request from Discord against `DISCORD_PUBLIC_KEY`. It refuses requests whose timestamp is more than five minutes away from the server clock, so keep the server's clock in sync.

### 3. Register the command

Run this once, from a checkout of Tail with the three variables set:

```sh
DISCORD_APPLICATION_ID=... DISCORD_PUBLIC_KEY=... DISCORD_BOT_TOKEN=... bun run discord:register
```

It replaces the application's global commands with `/tail` and prints `Registered /tail for application <id>.`. Run it again after upgrading Tail if the command's options changed. Discord can take up to an hour to show a new global command in every server.

### 4. File issues from Discord

Type `/tail`, then choose a **project**. The list shows only projects where your Tail account may create issues. You can also fill in **title**. Tail opens a form with **Title** and **Description**. When you submit it, Tail creates the issue as your Tail account and shows you a message only you can see, with a link to the issue.

### Link your Discord account

Discord doesn't tell Tail your email, so the first time you use `/tail`, Discord shows you a link that only you can see:

1. Open the link and sign in to Tail.
2. Check that the Discord name shown is yours.
3. Choose **Link my account**.
4. Run `/tail` again.

The link expires after 15 minutes. One link covers every server where the application is installed.

## Troubleshooting

- **Discord says the interactions endpoint URL is invalid**: Discord could not reach `/integrations/discord/interactions`, or Tail answered `401` because `DISCORD_PUBLIC_KEY` is wrong, or `404` because Discord is not configured.
- **`/tail` does not appear**: run `bun run discord:register`, and check that the application was installed with the `applications.commands` scope.
- **"The application did not respond"**: Tail took longer than three seconds or answered `401`. Check the web logs and the server clock.
- **No message in the channel**: check that the worker is running. A failed post fails the `notify.issue` job, which the queue retries. If the webhook was deleted in Discord, the job error says so. Remove the channel in Tail and add a new webhook URL.

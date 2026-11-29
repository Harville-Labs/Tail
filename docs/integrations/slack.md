# Slack

Tail's Slack app lets people file Tail issues from Slack, and posts a message to a channel when an issue arrives. Each issue gets one message per channel, and Tail edits that message as the issue changes. When feedback from a website form is synced to GitHub or GitLab, the same message gains a link to that issue. How this works is in [ADR 0003](../adr/0003-chat-notifications-render-from-state.md).

You create your own Slack app from the manifest in this repository, so Slack only ever talks to your Tail server.

## 1. Create the Slack app

1. Open `deploy/slack/manifest.yaml` and replace every `tail.example.com` with the host of your Tail `ORIGIN`. Slack must be able to reach these three URLs over HTTPS:
   - `https://<tail>/integrations/slack/commands`
   - `https://<tail>/integrations/slack/interactions`
   - `https://<tail>/integrations/slack/oauth`
2. Go to [api.slack.com/apps](https://api.slack.com/apps), choose **Create New App → From a manifest**, pick your workspace, and paste the edited manifest.
3. On the app's **Basic Information** page, copy the **Client ID**, **Client Secret**, and **Signing Secret**.

The manifest asks for these bot scopes and nothing else:

| Scope               | Why                                                                 |
| ------------------- | ------------------------------------------------------------------- |
| `commands`          | The `/tail` command and the **Create Tail issue** message shortcut. |
| `chat:write`        | Post and edit notification messages.                                |
| `chat:write.public` | Post to public channels without inviting the app first.             |
| `users:read`        | Required by Slack for `users:read.email`.                           |
| `users:read.email`  | Match a Slack user to a Tail account by email.                      |

## 2. Configure Tail

Set all three variables on the web and worker processes, then restart them:

```sh
SLACK_SIGNING_SECRET=...   # Basic Information → Signing Secret
SLACK_CLIENT_ID=...        # Basic Information → Client ID
SLACK_CLIENT_SECRET=...    # Basic Information → Client Secret
```

With none of them set, the Slack routes answer `404`. See [configuration.md](../configuration.md).

Tail checks every request from Slack against the signing secret (HMAC-SHA256, compared in constant time) and refuses requests whose timestamp is more than five minutes away from the server clock, so keep the server's clock in sync.

## 3. Connect the workspace

In Tail, open the project, then **Settings → Notifications** (`/projects/<KEY>/settings/notifications`). You need the owner or maintainer role.

Choose **Connect Slack**. Slack asks you to allow the app in your workspace; afterwards you are back on the notifications page with the workspace listed. Tail stores the bot token encrypted with `TAIL_SECRET_KEY`.

A workspace is connected once per Tail server. Every project's maintainers can then add its channels.

## 4. Add a channel

Under **Add a channel**:

- **Workspace**: the connected workspace.
- **Channel ID**: in Slack, open the channel's details. The ID, like `C0123ABCDEF`, is at the bottom of the **About** tab. For a private channel, also invite the app with `/invite @Tail`.
- **Post a message when**: the events that start a new message in this channel.
  - **Feedback arrives from a form**: an issue created through the [intake endpoint](../api.md#intake).
  - **Any other issue is created**: from the web app, the API, MCP, Slack, or sync.
  - **An issue changes status**.
  - **An issue is linked to GitHub**: when sync creates or imports the linked GitHub or GitLab issue.

Whatever the events, a channel's existing message is always edited to show the issue's current title, status, type, and linked GitHub or GitLab issues. The message never shows the reporter's email; feedback is shown as "via feedback form".

## 5. File issues from Slack

- **`/tail`** opens a form for a new issue. Text after the command, like `/tail Checkout is slow`, fills in the title.
- **Create Tail issue**, in a message's **More actions** menu, opens the same form with the message as the description.

The form lists the projects you may create issues in. The issue is created as your Tail account, and Slack shows you a message only you can see, with a link to the issue.

### Linking your Slack account

The first time you use `/tail`, Tail looks for your account:

1. If Slack has confirmed your email, and a Tail account has the same email and Tail has verified it, the two are linked automatically. Today that means accounts that sign in with SSO; Tail does not yet verify the email of password accounts.
2. Otherwise Slack shows you a link. Open it, sign in to Tail, check that the Slack name shown is yours, and choose **Link my account**. Then run `/tail` again. The link expires after 15 minutes.

## Troubleshooting

- **`/tail` says "dispatch_failed"**: Slack could not reach `/integrations/slack/commands`, or Tail answered `401` because `SLACK_SIGNING_SECRET` is wrong or the server clock is off.
- **No message in the channel**: check that the worker is running and that the channel ID is right. A failed post fails the `notify.issue` job, which the queue retries. A private channel needs the app invited.
- **Slack for Government**: set `SLACK_API_URL=https://slack-gov.com/api/`. Tail sends installs to the matching `oauth/v2/authorize` page.

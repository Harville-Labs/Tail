# GitHub

One integration links one Tail project to one GitHub repository. Tail syncs each issue's title, body, open or closed state, labels (by name), and comments both ways. Assignees and user accounts are not synced. How the merge works is in [ADR 0002](../adr/0002-sync-by-three-way-merge.md).

## 1. Create a token

Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) for the account Tail should act as. A bot account is best, since every issue and comment Tail writes on GitHub is shown as that account's.

- **Resource owner**: the user or organization that owns the repository.
- **Repository access**: Only select repositories, then pick the one repository.
- **Repository permissions**:
  - **Issues**: Read and write. Covers issues, comments, and labels.
  - **Metadata**: Read-only. GitHub adds this one for you.
- Nothing else. Tail does not create the webhook for you, so it needs no webhook permission.

Pick an expiry you will remember. When the token expires, the integration stops and shows the error on its settings page until you save a new token.

A classic token with the `repo` scope also works, but it can reach every repository the account can.

## 2. Connect the repository in Tail

Open the project, then **Settings → Integrations** (`/projects/<KEY>/settings/integrations`). You need the owner or maintainer role.

- **Repository**: `owner/name`.
- **Fine-grained personal access token**: the token from step 1. Tail encrypts it with `TAIL_SECRET_KEY` before storing it.
- **API URL**: leave empty for github.com. For GitHub Enterprise Server, use `https://<your-host>/api/v3`.
- **Create issues made in Tail on GitHub too**: when on, every issue created in Tail is also opened on GitHub. Issues opened on GitHub are always imported.

Tail checks the repository right away and then every 5 minutes. The first check imports every issue in the repository, open and closed, with its comments. Pull requests are skipped.

## 3. Add the webhook on GitHub

Webhooks make changes on GitHub reach Tail within seconds instead of at the next 5-minute check. In the repository, open **Settings → Webhooks → Add webhook**:

- **Payload URL**: the webhook URL shown on Tail's integration settings, `https://<tail>/webhooks/github/<integration id>`. GitHub must be able to reach it.
- **Content type**: `application/json`.
- **Secret**: the webhook secret shown on Tail's integration settings.
- **Which events**: Let me select individual events, then **Issues** and **Issue comments**.

GitHub's "ping" delivery gets a `200` with `"outcome": "ignored"`. A delivery with a wrong signature gets `401`.

## What to expect

- **Edits on one side** reach the other side. Closing an issue on GitHub moves it to `done` in Tail unless it is already closed there (for example `canceled`); reopening moves it to `todo` unless it is already open.
- **Labels** are matched by name. A label that exists on one side only is created on the other.
- **Edits on both sides** to different fields keep both edits. When both sides change the same field, the later edit wins, and the issue's activity shows a `sync.conflict` event with both values (the body's text is not copied into the event).
- **Comments** are copied both ways when they are created. Editing a comment after it synced is not carried across, since Tail comments cannot be edited.
- **Lost edit window**: GitHub has no conditional update, so an edit made on GitHub in the second between Tail reading an issue and writing it can be overwritten without a conflict event. Tail writes only the fields that changed in Tail, so only a same-field edit is at risk.
- **Pausing** stops all sync. Resuming checks the repository and pushes issues that changed in Tail while paused.
- **Removing** the integration deletes its links. Issues and comments stay on both sides.

## Troubleshooting

The integration's settings show its status and last error.

- **Stopped, "GitHub refused the token"**: the token expired, was revoked, or lacks Issues read and write on this repository. Save a new token; saving restarts sync.
- **Webhook deliveries fail with 401**: the secret on GitHub does not match the one on Tail's settings page.
- **Webhook deliveries fail with 404**: the URL's integration id is wrong, or the integration was removed.
- **Rate limited or GitHub unavailable**: the job is retried; the error clears after the next successful check.

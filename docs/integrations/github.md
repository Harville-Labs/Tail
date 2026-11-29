# GitHub

One integration links one Tail project to one GitHub repository. Tail syncs each issue's title, body, open or closed state, labels (by name), and comments both ways. Assignees and user accounts are not synced. How the merge works is in [ADR 0002](../adr/0002-sync-by-three-way-merge.md).

## 1. Create a token

Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) for the account Tail should act as. A bot account is best, since every issue and comment Tail writes on GitHub is shown as that account's.

- **Resource owner**: the user or organization that owns the repository.
- **Repository access**: Only select repositories, then pick the one repository.
- **Repository permissions**:
  - **Issues**: Read and write. Covers issues, comments, and labels.
  - **Pull requests**: Read-only. Lets Tail link pull requests to issues. Without it, issues still sync and the integration shows that pull requests can't be read.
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

Tail checks the repository right away and then every 5 minutes. The first check imports every issue in the repository, open and closed, with its comments. Pull requests are not imported as issues; they are linked to the issues they refer to (see Pull request links).

## 3. Add the webhook on GitHub

Webhooks make changes on GitHub reach Tail within seconds instead of at the next 5-minute check. In the repository, open **Settings → Webhooks → Add webhook**:

- **Payload URL**: the webhook URL shown on Tail's integration settings, `https://<tail>/webhooks/github/<integration id>`. GitHub must be able to reach it.
- **Content type**: `application/json`.
- **Secret**: the webhook secret shown on Tail's integration settings.
- **Which events**: Let me select individual events, then **Issues**, **Issue comments**, and **Pull requests**.

GitHub's "ping" delivery gets a `200` with `"outcome": "ignored"`. A delivery with a wrong signature gets `401`.

## What to expect

- **Edits on one side** reach the other side. Closing an issue on GitHub moves it to `done` in Tail unless it is already closed there (for example `canceled`); reopening moves it to `todo` unless it is already open.
- **Labels** are matched by name. A label that exists on one side only is created on the other.
- **Edits on both sides** to different fields keep both edits. When both sides change the same field, the later edit wins, and the issue's activity shows a `sync.conflict` event with both values (the body's text is not copied into the event).
- **Comments** are copied both ways when they are created. Editing a comment after it synced is not carried across, since Tail comments cannot be edited.
- **Lost edit window**: GitHub has no conditional update, so an edit made on GitHub in the second between Tail reading an issue and writing it can be overwritten without a conflict event. Tail writes only the fields that changed in Tail, so only a same-field edit is at risk.
- **Attachments** can't be uploaded through the GitHub API, so synced bodies and comments link to the file in Tail. Readers on GitHub need a Tail account that can see the issue to open it.
- **Pausing** stops all sync. Resuming checks the repository and pushes issues that changed in Tail while paused.
- **Removing** the integration deletes its links. Issues and comments stay on both sides.

## Pull request links

A pull request is linked to a Tail issue when it refers to it:

- Its description uses a closing keyword on a synced issue of the same repository: `close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves`, or `resolved`, in any case, with an optional colon, followed by `#12`, `owner/repo#12`, or the issue's URL. Each issue needs its own keyword (`Fixes #1, fixes #2`). The keyword closes the issue when the pull request merges, as GitHub does.
- A Tail key of this project, such as `TAIL-12`, appears in its title or description, or in any case in its source branch (`fix/tail-12-crash`). A key after a closing keyword (`Fixes TAIL-12`) closes the issue too.

The issue page, `GET /api/v1/issues/{key}`, and the MCP `get_issue` tool show each linked pull request with its title, its state (`open`, `draft`, `merged`, or `closed`), and whether it closes the issue. Closing keywords in commit messages are not read. A pull request that stops referring to an issue is unlinked.

When a link is new or its state changes, Tail moves the issue's status:

- A pull request that is ready for review (not a draft) moves an open issue that is before `in_review` to `in_review`.
- A merged pull request that closes the issue moves it to `done`. GitHub also closes its own issue, and that sync lands on `done` too, in either order.
- A draft, a pull request closed without merging, or a merged one that does not close the issue changes no status.
- An issue is never moved backwards or out of `done` or `canceled`, and a status you set by hand stays until the pull request changes again.

Each move shows in the issue's activity as the integration's, naming the pull request. Tail checks pull requests updated in the last 14 days when the integration starts, then those updated since each 5-minute check.

## Troubleshooting

The integration's settings show its status and last error.

- **Stopped, "GitHub refused the token"**: the token expired, was revoked, or lacks Issues read and write on this repository. Save a new token; saving restarts sync.
- **"GitHub refused to show pull requests"**: the token lacks Pull requests read access. Issues keep syncing; add the permission to link pull requests.
- **Webhook deliveries fail with 401**: the secret on GitHub does not match the one on Tail's settings page.
- **Webhook deliveries fail with 404**: the URL's integration id is wrong, or the integration was removed.
- **Rate limited or GitHub unavailable**: the job is retried; the error clears after the next successful check.

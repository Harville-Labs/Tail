# GitLab

One integration links one Tail project to one GitLab project, on gitlab.com or on a self-managed GitLab. Tail syncs each issue's title, description, open or closed state, labels (by name), and comments both ways. Assignees and user accounts are not synced. How the merge works is in [ADR 0002](../adr/0002-sync-by-three-way-merge.md).

Tail never copies anything private out of GitLab. It skips confidential issues, internal notes, and system notes (the "changed the title" and "added label" lines GitLab writes itself).

## 1. Create a token

Tail needs a token with the **`api`** scope and at least the **Planner** role on the project. Planner is the smallest role that can edit other people's issues, close and reopen them, and change their labels. Reporter and higher roles work too. `read_api` is not enough, since Tail writes issues and comments. To link merge requests, the role must also be able to read them; if it can't, issues keep syncing and the integration says why.

Use a **project access token** where you can:

1. In the GitLab project, open **Settings → Access tokens → Add new token**. You need the Maintainer or Owner role.
2. **Token name**: `Tail`. GitLab creates a bot user with this name, and every issue and comment Tail writes on GitLab is shown as that bot's.
3. **Role**: Planner.
4. **Scopes**: `api` only.
5. **Expiration date**: GitLab requires one, at most 365 days away by default.

Project access tokens need GitLab.com Premium or Ultimate. Self-managed GitLab has them on every tier. On GitLab.com Free, create a separate GitLab account for Tail, add it to the project with the Planner role, and give Tail a [personal access token](https://gitlab.com/-/user_settings/personal_access_tokens) of that account with the `api` scope. A group access token with the same role and scope also works, but it can reach every project in the group.

When the token expires, the integration stops and shows the error on its settings page until you save a new token.

## 2. Connect the project in Tail

Open the project, then **Settings → Integrations** (`/projects/<KEY>/settings/integrations`). You need the owner or maintainer role.

- **Provider**: GitLab.
- **Project path**: the path after the host, like `group/project` or `group/subgroup/project`.
- **Project access token**: the token from step 1. Tail encrypts it with `TAIL_SECRET_KEY` before storing it.
- **GitLab URL**: leave empty for gitlab.com. For self-managed GitLab, use the address you open GitLab at, like `https://gitlab.example.com`, or `https://example.com/gitlab` when GitLab is served under a path. Tail adds `/api/v4` itself.
- **Create issues made in Tail on GitLab too**: when on, every issue created in Tail is also opened on GitLab. Issues opened on GitLab are always imported.

Tail checks the project right away and then every 5 minutes. The first check imports every issue in the project, open and closed, with its comments.

## 3. Add the webhook on GitLab

Webhooks make changes on GitLab reach Tail within seconds instead of at the next 5-minute check. In the GitLab project, open **Settings → Webhooks → Add new webhook**:

- **URL**: the webhook URL shown on Tail's integration settings, `https://<tail>/webhooks/gitlab/<integration id>`. GitLab must be able to reach it. A self-managed GitLab blocks webhooks to private addresses unless an administrator allows local network requests.
- **Secret token**: the webhook secret shown on Tail's integration settings. GitLab sends it in the `X-Gitlab-Token` header. Leave the signing token empty; Tail checks the secret token.
- **Trigger**: **Work item events** (called **Issues events** on older GitLab versions), **Comments**, and **Merge request events**. Leave the confidential events off; Tail ignores them.
- **Enable SSL verification**: on.

Tail answers a delivery it queued with `202`, and one it ignores (a merge request comment, a confidential issue, a system note) with `200`. A wrong secret token gets `401` and an unknown integration id gets `404`. GitLab disables a webhook for a while after four failed deliveries in a row, and for good after forty, so fix a `401` or `404` soon and then re-enable the webhook with **Test**.

## What to expect

- **Edits on one side** reach the other side. Closing an issue on GitLab moves it to `done` in Tail unless it is already closed there (for example `canceled`); reopening moves it to `todo` unless it is already open.
- **Labels** are matched by name. A label that exists on one side only is created on the other. Scoped labels like `priority::high` sync as plain names. GitLab's API splits label names at commas, so a Tail label with a comma in its name becomes several labels on GitLab.
- **Edits on both sides** to different fields keep both edits. When both sides change the same field, the later edit wins, and the issue's activity shows a `sync.conflict` event with both values (the description's text is not copied into the event).
- **Comments** are copied both ways when they are created. Editing a comment after it synced is not carried across, since Tail comments cannot be edited.
- **Confidential issues** are not imported. An issue made confidential after it synced stops syncing; the Tail copy stays as it was.
- **Lost edit window**: GitLab has no conditional update, so an edit made on GitLab in the second between Tail reading an issue and writing it can be overwritten without a conflict event. Tail writes only the fields that changed in Tail, so only a same-field edit is at risk.
- **Attachments** can't be uploaded through the GitLab API, so synced bodies and comments link to the file in Tail. Readers on GitLab need a Tail account that can see the issue to open it.
- **Pausing** stops all sync. Resuming checks the project and pushes issues that changed in Tail while paused.
- **Removing** the integration deletes its links. Issues and comments stay on both sides.

## Merge request links

A merge request is linked to a Tail issue when it refers to it:

- Its description uses a closing keyword on a synced issue of the same project: `close`, `closes`, `closed`, `closing`, `fix`, `fixes`, `fixed`, `fixing`, `resolve`, `resolves`, `resolved`, `resolving`, `implement`, `implements`, `implemented`, or `implementing`, lowercase or with a capital first letter, with an optional colon, followed by `#12`, `group/project#12`, or the issue's URL. One keyword can take a list: `Closes #1, #2 and issue #3`. The keyword closes the issue when the merge request merges, as GitLab does.
- A Tail key of this project, such as `TAIL-12`, appears in its title or description, or in any case in its source branch (`fix/tail-12-crash`). A key after a closing keyword (`Fixes TAIL-12`) closes the issue too.

The issue page, `GET /api/v1/issues/{key}`, and the MCP `get_issue` tool show each linked merge request with its title, its state (`open`, `draft`, `merged`, or `closed`), and whether it closes the issue. Closing keywords in commit messages are not read. A merge request that stops referring to an issue is unlinked.

When a link is new or its state changes, Tail moves the issue's status:

- A merge request that is ready for review (not a draft) moves an open issue that is before `in_review` to `in_review`.
- A merged merge request that closes the issue moves it to `done`. GitLab also closes its own issue, and that sync lands on `done` too, in either order.
- A draft, a merge request closed without merging, or a merged one that does not close the issue changes no status.
- An issue is never moved backwards or out of `done` or `canceled`, and a status you set by hand stays until the merge request changes again.

Each move shows in the issue's activity as the integration's, naming the merge request. Tail checks merge requests updated in the last 14 days when the integration starts, then those updated since each 5-minute check.

## Troubleshooting

The integration's settings show its status and last error.

- **Stopped, "GitLab refused the token"**: the token expired, was revoked, lacks the `api` scope, or its role is below Planner. Save a new token; saving restarts sync.
- **"GitLab returned HTTP 404"** on every check: the project path is wrong, or the token's bot or account is not a member of the project.
- **"GitLab refused to show merge requests"**: merge requests are turned off on the project, or the token's role can't read them. Issues keep syncing.
- **Webhook deliveries fail with 401**: the secret token on GitLab does not match the webhook secret on Tail's settings page.
- **Webhook deliveries fail with 404**: the URL's integration id is wrong, or the integration was removed.
- **Rate limited or GitLab unavailable**: the job is retried; the error clears after the next successful check.

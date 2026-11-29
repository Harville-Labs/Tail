# GitHub

One integration links one Tail project to one GitHub repository. Tail syncs each issue's title, body, open or closed state and close reason, labels (by name), milestone (by title), comments, parent (as a sub-issue), and blockers (as issue dependencies) both ways. Assignees and user accounts are not synced. How the merge works is in [ADR 0002](../adr/0002-sync-by-three-way-merge.md).

Tail connects to GitHub through a GitHub App that belongs to your Tail instance. An instance admin creates the app once; after that, project owners and maintainers add it to the GitHub accounts and organizations whose repositories they want to sync. Tail never asks for a personal access token.

Everything Tail writes on GitHub, issues and comments, shows as the app's bot, like `tail-acme[bot]`.

## Before you start

- GitHub must be able to reach `ORIGIN` ([configuration](../configuration.md)). It sends the app's webhooks to `<ORIGIN>/webhooks/github` and brings people back to Tail after they confirm something on GitHub. Without webhooks, sync still works through the 5-minute poll.
- GitHub Enterprise Server works the same way. You give its address when creating the app.

## 1. Create the GitHub App

A new instance's first admin is taken through this by first-run setup. Otherwise, open **Instance admin → GitHub App**.

1. **Who owns the app**: an organization (recommended, so the app outlives anyone's account) and its name, or your personal account. You need to be an owner of the organization.
2. **GitHub Enterprise Server URL**: leave empty for github.com. For Enterprise Server, the address you open GitHub at, like `https://github.acme.com`.
3. Choose **Create GitHub App**. Tail sends GitHub a manifest and GitHub shows the app for you to confirm. The name is `Tail (<your host>)` with a short suffix so two instances never ask for the same one; you can change it there.
4. Confirm on GitHub. GitHub returns you to Tail, which stores the app's id, keys, and secrets, encrypted with `TAIL_SECRET_KEY`.

The app asks for:

| Permission    | Access       | Why                                               |
| ------------- | ------------ | ------------------------------------------------- |
| Issues        | Read & write | Issues, comments, and labels                      |
| Pull requests | Read         | Linking pull requests to the issues they refer to |
| Contents      | Read         | Importing issue templates                         |
| Metadata      | Read         | Required by GitHub for every app                  |

It subscribes to the **Issues**, **Issue comment**, **Pull request**, **Sub-issues**, and **Issue dependencies** events, and is private to the account that owns it. An app created by an earlier Tail may lack some of these; see [Updating an older app](#updating-an-older-app).

### Updating an older app

GitHub keeps the permissions and events an app was created with, so an app created by an earlier Tail doesn't get new ones by itself. Sync keeps working; only the features that need them are affected:

| Missing                                          | Effect                                                                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| **Sub-issues** and **Issue dependencies** events | Sub-issue and dependency changes made on GitHub reach Tail at the next 5-minute check or when someone opens the issue. |
| **Contents** read permission                     | Importing issue templates fails with "GitHub refused to show the repository's files".                                  |

To add them:

1. On GitHub, open the app's settings (**Instance admin → GitHub App** links there), then **Permissions & events**.
2. Under **Repository permissions**, set **Contents** to **Read-only**. Under **Subscribe to events**, tick **Sub-issues** and **Issue dependencies**. Save.
3. A new permission needs each installation's consent: an owner of each account the app is installed on opens that account's **Settings → GitHub Apps → Configure** and accepts the new permissions from the banner there. Events need no consent.

An instance has one app. **Instance admin → GitHub App** shows it, the accounts it is installed on, and **Remove from Tail**. Removing it pauses every GitHub integration; the app stays on GitHub until you delete it there.

## 2. Add the app to GitHub

Open the project, then **Settings → Integrations** (`/projects/<KEY>/settings/integrations`). You need the owner or maintainer role. Choose **Add to GitHub**. GitHub asks which account or organization to install the app on and which repositories it may use, then sends you back to the integrations page.

A project can use an installation that was added from it. Instance admins can use every installation. When an installation already exists, Tail can't tell from GitHub's redirect who made it, so someone who is not an instance admin can only use an installation they create from their project or one their project already has.

To give the app more repositories later, choose **Manage on GitHub** next to the account. That opens the installation's settings on GitHub.

## 3. Connect repositories

The integrations page lists the repositories each installation can see. Check the ones to sync and choose **Connect selected**.

- **Import**: which GitHub issues come into Tail. **Open issues only** (the default), **Issues updated since a date**, or **All issues, open and closed**. Issues that are already linked always sync, so an imported issue that is later closed stays in step.
- **Selected by default for new issues**: when on, the new issue form starts with this repository checked, and issues made through the API, MCP, Slack, Discord, or a feedback form without a choice go here too. Each issue Tail opens on GitHub carries a hidden `<!-- tail:<id> -->` line at the end of its description so a crash can't create it twice ([recovery](recovery.md)).

Tail checks the repository right away and then every 5 minutes (every minute while webhooks are not arriving). The first check imports the issues the import setting covers, with their comments. Pull requests are not imported as issues; they are linked to the issues they refer to (see Pull request links). Issues the app itself opened are shown without an imported author.

Connecting more repositories from an installation the project already has needs no trip to GitHub.

## Webhooks

There is nothing to set up. GitHub sends every installation's events to the app's one webhook, `<ORIGIN>/webhooks/github`, signed with the app's webhook secret. Tail checks the signature and hands each delivery to every integration that syncs its repository, in any project. A wrong signature gets `401`, and a delivery for a repository no project syncs gets `200` with `"outcome": "ignored"`.

Tail also hears when the app loses access, and pauses the affected integrations with a message on the integrations page:

- **The app was uninstalled** from an account: add it to GitHub again and connect the repository, which resumes sync and keeps its links.
- **The installation was suspended**: unsuspend it in the account's GitHub settings, then press **Resume**.
- **A repository was taken away** from the installation: grant it again with **Manage on GitHub**, then press **Resume**.

## What to expect

- **Edits on one side** reach the other side. Closing an issue on GitHub moves it to the first Completed status in Tail unless it is already closed there (for example in a Canceled status). Reopening moves it to the first Unstarted status unless it is already open. Tail decides by the status's [category](../guide/issues.md#statuses), so renamed and added statuses sync the same way. Issues imported from GitHub start in the first Triage status, or the first Completed status if they are closed.
- **Labels** are matched by name. A label that exists on one side only is created on the other.
- **Milestones and close reasons** are described [below](#milestones-due-dates-and-close-reasons).
- **Edits on both sides** to different fields keep both edits. When both sides change the same field, the later edit wins, and the issue's activity shows a `sync.conflict` event with both values (the body's text is not copied into the event).
- **Comments** are copied both ways when they are created. Editing a comment after it synced is not carried across, since Tail comments cannot be edited.
- **Edits a second apart**: GitHub has no conditional update. Tail re-reads an issue before and after writing it and merges again if it changed, recording a `sync.conflict` event. Only a same-field edit that lands in the round trip between that re-read and the write can be overwritten without one.
- **Attachments** can't be uploaded through the GitHub API, so synced bodies and comments link to the file in Tail. Readers on GitHub need a Tail account that can see the issue to open it.
- **Pausing** stops all sync. Unpausing checks the repository and pushes issues that changed in Tail while paused.
- **Resync now** runs the check at once; **Full resync** re-reads every issue in the import scope. What happens during outages, and how long until both sides agree again, is in [recovery.md](recovery.md).
- **Deleted or transferred issues** are unlinked, with a line in the Tail issue's activity. The Tail issue stays.
- **Removing** the integration deletes its links. Issues and comments stay on both sides.

## Milestones, due dates, and close reasons

- **Milestones** match by title. When an issue's milestone is missing on the other side, sync creates it there with its description, due date, and state. After that, each milestone's title, description, due date, and open or closed state sync both ways, merged against what both sides last agreed on, like issue fields. A repository's milestones are checked on every poll. A milestone deleted on GitHub is unlinked and kept in Tail.
- **Due dates on milestones**: GitHub stores a milestone's due date as a timestamp. Tail writes noon UTC and reads back the date, so the date doesn't move between time zones.
- **Due dates and estimates on issues** stay in Tail. GitHub issues have neither, so they are never sent and never cleared by a sync.
- **Close reasons**: canceling an issue in Tail closes the GitHub issue as _not planned_, and completing it closes it as _completed_. An issue closed on GitHub as _not planned_ or as a _duplicate_ moves to the first Canceled status in Tail; one closed as _completed_ moves to the first Completed status. Moving an already closed issue between Completed and Canceled reopens and closes it on GitHub, because GitHub only takes a new reason when the state changes.

## Sub-issues and dependencies

A Tail issue's parent syncs as a GitHub sub-issue, and its **Blocked by** issues as GitHub issue dependencies, both ways, merged against the last synced state like labels. See [Sub-issues, epics, and relations](../guide/issues.md#sub-issues-epics-and-relations).

- **Both issues must be synced.** GitHub refers to issues by their own ids, so a relation reaches GitHub only when both issues are linked to the same GitHub instance. Until the other issue is linked, the relation stays in Tail and waits; it is pushed as soon as that issue gets its GitHub copy.
- **Across repositories.** GitHub needs a sub-issue and its parent to have the same owner. A dependency may cross repositories, so a blocker in `acme/api` and a blocked issue in `acme/web` sync when both repositories are connected to the Tail project. A parent in a repository with another owner stays in Tail.
- **Across Tail projects.** Relations between issues in different Tail projects stay in Tail. A parent is always in the same project.
- **Issues Tail doesn't know.** A dependency on GitHub that names an issue Tail hasn't linked in this project is left alone: Tail neither imports it as a relation nor removes it. A GitHub parent Tail doesn't know reads as no parent.
- **Duplicates.** Closing an issue as a duplicate in Tail closes the GitHub issue as a _duplicate_ of the original, when the original is synced too. GitHub's API doesn't say which issue a duplicate points to, so an issue closed as a duplicate on GitHub moves to Canceled in Tail without a duplicate relation.
- **GitHub Enterprise Server** keeps parents and blockers in Tail; Tail syncs them with github.com only.
- **A relation GitHub refuses**, such as a sub-issue under a parent with another owner, shows its error on the integration and stays in Tail. Sync of everything else goes on, and the next sync tries the relation again.

## Several repositories in one project

A project can connect several repositories, on GitHub, GitLab, or both. Each issue lives in the repositories chosen for it:

- **A new issue** goes into the repositories checked in the new issue form, which starts with the ones marked **Selected by default for new issues**. With none checked it stays in Tail. The API and MCP take a `repositories` list; without one, and for issues from Slack, Discord, and feedback forms, the defaults apply.
- **An imported issue** stays in the repository it came from. Editing it in Tail never copies it into another one.
- **Also open in…** on the issue page opens an issue in another connected repository later. It needs the member role or higher.

When an issue is in two or more repositories, each copy's description ends with a line Tail manages, under a hidden `<!-- tail:copies -->` line, that links the other copies by full URL:

```text
Also tracked in: https://github.com/acme/api/issues/12, https://gitlab.com/acme/web/-/issues/5
```

Tail rewrites the line when a copy is added or the description is pushed, and strips it when reading, so it never shows in Tail. Edits above it sync as usual. GitHub turns the URLs into cross-references on the linked issues.

A pull request in one repository can close an issue tracked in another: a closing keyword followed by `owner/name#12` or the issue's URL works for any repository connected to the project. References to repositories the project doesn't connect are ignored.

## Pull request links

A pull request is linked to a Tail issue when it refers to it:

- Its description uses a closing keyword on a synced issue of the same repository, or of another repository connected to the project: `close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves`, or `resolved`, in any case, with an optional colon, followed by `#12`, `owner/repo#12`, or the issue's URL. Each issue needs its own keyword (`Fixes #1, fixes #2`). The keyword closes the issue when the pull request merges, as GitHub does.
- A Tail key of this project, such as `TAIL-12`, appears in its title or description, or in any case in its source branch (`fix/tail-12-crash`). A key after a closing keyword (`Fixes TAIL-12`) closes the issue too.

The issue page, `GET /api/v1/issues/{key}`, and the MCP `get_issue` tool show each linked pull request with its title, its state (`open`, `draft`, `merged`, or `closed`), and whether it closes the issue. Closing keywords in commit messages are not read. A pull request that stops referring to an issue is unlinked.

When a link is new or its state changes, Tail moves the issue's status:

- A pull request that is ready for review (not a draft) moves an open issue to the first Review status. If the project has no Review status, it moves the issue to the first Started status instead.
- A merged pull request that closes the issue moves it to the first Completed status. GitHub also closes its own issue, and that sync lands on the same status, in either order.
- A draft, a pull request closed without merging, or a merged one that does not close the issue changes no status.
- An issue is never moved to an earlier category or out of a Completed or Canceled status, and a status you set by hand stays until the pull request changes again.

Each move shows in the issue's activity as the integration's, naming the pull request. Tail checks pull requests updated in the last 14 days when the integration starts, then those updated since each 5-minute check.

## Import issue templates

**Settings → Templates → Import from GitHub** reads the repository's `.github/ISSUE_TEMPLATE` folder: Markdown templates, and issue forms converted to Markdown. [Issue templates](../guide/templates.md#import-from-github-or-gitlab) says how each is read. Tail reads the folder only when you open the import page, through the app's Contents read permission, and never writes to it.

## Troubleshooting

The integration's settings show its status and last error.

- **Paused, "The Tail GitHub App was uninstalled", "suspended", or "lost access"**: see Webhooks above for the fix for each.
- **Stopped, "GitHub refused the Tail GitHub App"**: the installation no longer grants Issues read and write on this repository. Fix it on GitHub, then press **Resume**.
- **"GitHub refused to show pull requests"**: the installation has not accepted the Pull requests permission. Issues keep syncing; accept the permission on GitHub to link pull requests.
- **"GitHub refused to show the repository's files"** when importing templates: the installation has not accepted the Contents permission. See [Updating an older app](#updating-an-older-app).
- **Webhook deliveries fail with 401**: the webhook secret in the app's settings on GitHub was changed. Remove the app from Tail and create it again, or set the secret back.
- **Rate limited**: each installation has its own GitHub budget. The job waits until it resets, and the error says when sync continues. The settings page shows the requests left. Tail keeps the last tenth of the budget in reserve, and polls use conditional requests, so an idle integration costs almost nothing.
- **GitHub unavailable**: jobs retry with backoff for about 16 minutes, then the next check catches up.
- **Stopped, "GitHub has no repository …"**: it was deleted, renamed, or moved, or removed from the installation. Links are kept. Fix it, then press **Resume**.
- **Webhooks are not arriving**: the settings page says why and lists the fix steps. Tail polls every minute until a delivery arrives. The app's **Advanced** settings on GitHub list each recent delivery and let you redeliver it.

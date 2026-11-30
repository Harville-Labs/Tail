# GitHub

One integration links one Tail project to one GitHub repository. A team can keep working in GitHub while others use Tail: issues, comments, labels, milestones, assignees, issue types, parents, blockers, and deletions sync both ways. A few fields stay in Tail because GitHub has nowhere to keep them. [What syncs](#what-syncs) lists every field. How the merge works is in [ADR 0002](../adr/0002-sync-by-three-way-merge.md).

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

| Permission    | Access       | Why                                                                                                           |
| ------------- | ------------ | ------------------------------------------------------------------------------------------------------------- |
| Issues        | Read & write | Issues, comments, labels, milestones, assignees, and issue types                                              |
| Pull requests | Read         | Linking pull requests to the issues they refer to                                                             |
| Contents      | Read         | Importing issue templates                                                                                     |
| Metadata      | Read         | Required by GitHub for every app. It also covers the **Label** event and reading the repository's issue types |

It subscribes to the **Issues**, **Issue comment**, **Label**, **Milestone**, **Pull request**, **Sub-issues**, and **Issue dependencies** events. Its **Redirect URI** is `<ORIGIN>/settings/account/github/callback`, where GitHub sends people back after they [link their GitHub account](../guide/linked-accounts.md). The app is private to the account that owns it. An app created by an earlier Tail may lack some of these; see [Updating an older app](#updating-an-older-app).

The app doesn't ask for **Administration**, so it can't be counted on to delete issues. See [Deleting and transferring issues](#deleting-and-transferring-issues).

### Updating an older app

GitHub keeps the permissions, events, and redirect URIs an app was created with, and has no API for Tail to change them, so an app created by an earlier Tail doesn't get new ones by itself. Sync keeps working; only the features that need them are affected.

| Missing                                          | Effect                                                                                                                                                                                   |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Label** event                                  | Labels created, renamed, recolored, described, or deleted on GitHub reach Tail at the next 5-minute poll instead of within seconds. A change to an issue's labels still arrives at once. |
| **Milestone** event                              | Milestones edited, closed, reopened, or deleted on GitHub reach Tail at the next 5-minute poll instead of within seconds.                                                                |
| **Redirect URI**                                 | GitHub refuses **Link with GitHub**, so Tail hides the button and tells people an admin must finish the app. Assignees sync only for accounts an instance admin links.                   |
| **Sub-issues** and **Issue dependencies** events | Sub-issue and dependency changes made on GitHub reach Tail at the next 5-minute poll or when someone opens the issue.                                                                    |
| **Contents** read permission                     | Importing issue templates fails with "GitHub refused to show the repository's files".                                                                                                    |

Tail tells instance admins what is missing. **Instance admin → GitHub App** shows an **Update your GitHub App** checklist, and a project's **Settings → Integrations** links to it. The checklist shows each item as done or not:

- **Redirect URI**, with the exact URI and a copy button. GitHub's settings don't say whether an app has it, so the item is done when the app was created by this version of Tail, when an admin presses **I've added it**, or as soon as anyone links a GitHub account, which proves it works.
- **Webhook events**, naming the events GitHub reports the app lacks. Tail reads them from GitHub each time the page loads.
- **Open the app's settings on GitHub**, a direct link to the page where both are changed.

The checklist disappears once both items are done. An admin who opens **Link your accounts** while the redirect URI is missing sees the checklist there too.

Full sync needs no new repository permission. **Issues** read and write covers labels, milestones, assignees, and issue types. **Metadata** read covers the **Label** event and the repository's list of issue types. To add the rest:

1. On GitHub, open the app's settings. **Instance admin → GitHub App** links there.
2. Under **General → Identifying and authorizing users**, choose **Add Redirect URI** (formerly **Callback URL**) and add `<ORIGIN>/settings/account/github/callback`, with your Tail's `ORIGIN`. Save. Then press **I've added it** on the checklist in Tail.
3. Under **Permissions & events → Subscribe to events**, tick **Label** and **Milestone**. Tick **Sub-issues** and **Issue dependencies** too if they are not ticked. Save.
4. If **Contents** is not **Read-only** under **Repository permissions**, set it and save. A new permission needs each installation's consent: an owner of each account the app is installed on opens that account's **Settings → GitHub Apps → Configure** and accepts the new permissions from the banner there.

Events and redirect URIs need no consent, so steps 2 and 3 take effect at once.

GitHub documents no GitHub App permission for its GraphQL `deleteIssue` mutation, which is the only way to delete an issue through the API. For people, GitHub lets only repository admins delete issues. Tail doesn't ask for **Administration**, and GitHub doesn't say whether it would help. Tail tries the deletion anyway. When GitHub refuses, Tail closes the issue as not planned with a comment saying it was deleted in Tail, remembers the refusal for that repository, and says so in the delete dialog from then on.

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

## What syncs

"Both ways" means a change on either side reaches the other, merged against the last copy both sides agreed on. A change made in Tail is sent to GitHub within seconds. A change made on GitHub arrives within seconds by webhook, or at the next 5-minute poll if the webhook was lost, unless the row says otherwise.

| What                                                                   | Direction  | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Issue title                                                            | Both ways  | Merged field by field, like every issue field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Issue body                                                             | Both ways  | The hidden `<!-- tail:<id> -->` marker and the **Also tracked in** line are kept out of what Tail shows.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Open or closed                                                         | Both ways  | From the status's [category](../guide/issues.md#statuses). Closing on GitHub moves the issue to the first Completed or Canceled status, by close reason. Reopening moves it to the first Unstarted status.                                                                                                                                                                                                                                                                                                                                      |
| Close reason                                                           | Both ways  | Completed is _completed_ and Canceled is _not planned_. An issue closed on GitHub as a _duplicate_ moves to Canceled. See [Milestones, due dates, and close reasons](#milestones-due-dates-and-close-reasons).                                                                                                                                                                                                                                                                                                                                  |
| Labels on issues                                                       | Both ways  | Matched by name, ignoring case. A label on one side only is created on the other.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Labels as objects: create, rename, recolor, description, delete        | Both ways  | Each Tail label is linked to GitHub's label by its id, so a rename stays a rename. The **Label** event brings GitHub's changes. GitHub keeps no edit time for labels, so Tail wins a field both sides changed. Descriptions are at most 100 characters, GitHub's limit. See [Labels](#labels).                                                                                                                                                                                                                                                  |
| Milestones on issues                                                   | Both ways  | Matched by title. A milestone missing on one side is created there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Milestones as objects: title, description, due date, state, and delete | Both ways  | For every milestone an issue has used. The **Milestone** event brings GitHub's changes. Deleting a milestone on either side deletes it on the other and takes it off its issues.                                                                                                                                                                                                                                                                                                                                                                |
| Due date on issues                                                     | Tail only  | GitHub issues have no due date. It is never sent and never cleared by sync. Milestone due dates sync.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Estimate                                                               | Tail only  | GitHub issues have no estimate or weight.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Issue type                                                             | Both ways  | Matched by name with the organization's issue types **Bug**, **Feature**, **Task**, and **Feedback**, ignoring case. No type, or a type Tail doesn't have, changes nothing in Tail. An issue imported with no type gets **Task** in Tail only, so connecting a repository doesn't give its issues a type nobody chose; once someone changes the type in Tail, the new type is set on GitHub. A Tail type the repository lacks clears the type on GitHub. Repositories without issue types, such as a personal account's, keep the type in Tail. |
| Assignees                                                              | Both ways  | Through [linked accounts](../guide/linked-accounts.md) only. Tail has one assignee per issue; GitHub's other assignees show on the issue, read-only. See [Assignees](#assignees).                                                                                                                                                                                                                                                                                                                                                               |
| Comments: create, edit, delete                                         | Both ways  | Each synced comment is linked to its copy. An edit merges like a field, and the later edit wins a conflict. Deleting a comment on either side deletes its copy. The **Issue comment** event brings GitHub's changes.                                                                                                                                                                                                                                                                                                                            |
| Issue deletion                                                         | Both ways  | An issue deleted on GitHub is deleted in Tail. GitHub may refuse to let the app delete one; Tail then closes it as not planned with a comment. See [Deleting and transferring issues](#deleting-and-transferring-issues).                                                                                                                                                                                                                                                                                                                       |
| Issue transfer                                                         | To Tail    | An issue transferred to a repository the project connects stays linked to the same Tail issue. A transfer anywhere else unlinks it and keeps the Tail issue. Tail has no transfer of its own.                                                                                                                                                                                                                                                                                                                                                   |
| Parent                                                                 | Both ways  | As a GitHub sub-issue, on github.com only. Both issues must be synced and their repositories must have the same owner. See [Sub-issues and dependencies](#sub-issues-and-dependencies).                                                                                                                                                                                                                                                                                                                                                         |
| Blockers                                                               | Both ways  | As GitHub issue dependencies, on github.com only, across repositories the project connects.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Duplicates                                                             | To GitHub  | Closing an issue as a duplicate in Tail closes it on GitHub as a duplicate of the original, when the original is synced. GitHub's API doesn't say which issue a duplicate points to, so a GitHub duplicate moves to Canceled in Tail with no relation.                                                                                                                                                                                                                                                                                          |
| Pull request links                                                     | To Tail    | Read from pull requests and their branches, and shown on the Tail issue. They move its status. See [Pull request links](#pull-request-links).                                                                                                                                                                                                                                                                                                                                                                                                   |
| Priority                                                               | Tail only  | GitHub issues have no priority field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Status beyond open or closed                                           | Tail only  | GitHub issues are only open or closed. The status's category decides which, and the close reason.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Cycles                                                                 | Tail only  | GitHub keeps iterations on Projects boards, not on issues. See [Cycles](../guide/cycles.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Lock                                                                   | Not synced | Tail has no locked conversations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Pin                                                                    | Not synced | Tail has no pinned issues.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Reactions                                                              | Not synced | Tail has no reactions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Attachments                                                            | Both ways  | As links only. The GitHub API can't upload files, so a synced body or comment links to the file in Tail, and readers on GitHub need a Tail account that can see the issue to open it. Files attached on GitHub stay on GitHub and show in Tail as links to it.                                                                                                                                                                                                                                                                                  |
| Issue templates                                                        | To Tail    | Imported when you choose to. Tail never writes them. See [Import issue templates](#import-issue-templates).                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## What to expect

- **Statuses.** Tail decides open and closed by the status's [category](../guide/issues.md#statuses), so renamed and added statuses sync the same way. Closing an issue on GitHub leaves it alone in Tail if it is already closed there, and reopening leaves it alone if it is already open. Issues imported from GitHub start in the first Triage status, or the first Completed status if they are closed.
- **Edits on both sides** to different fields keep both edits. When both sides change the same field, the later edit wins, and the issue's activity shows a `sync.conflict` event with both values (the body's text is not copied into the event).
- **Edits a second apart**: GitHub has no conditional update. Tail re-reads an issue before and after writing it and merges again if it changed, recording a `sync.conflict` event. Only a same-field edit that lands in the round trip between that re-read and the write can be overwritten without one.
- **Comments written on GitHub** show in Tail under the GitHub login, with no Tail author. Nobody can edit them in Tail, and only maintainers and owners can delete them. People in Tail edit and delete their own comments; see [Comments](../guide/issues.md#comments).
- **Pausing** stops all sync. Unpausing checks the repository and pushes issues that changed in Tail while paused. Deletions made in Tail while paused wait and run within 15 minutes of resuming.
- **Resync now** runs the check at once; **Full resync** re-reads every issue in the import scope. What happens during outages, and how long until both sides agree again, is in [recovery.md](recovery.md).
- **Removing** the integration deletes its links. Issues, comments, labels, and milestones stay on both sides.

## Labels

Each Tail label is linked to one GitHub label in each connected repository, by GitHub's label id. Every poll merges the project's labels with the repository's, and the **Label** event runs the same merge within seconds.

- **The first link** between a Tail label and a GitHub label with the same name takes GitHub's color and description, so Tail's grey labels for imported names don't recolor a repository.
- **A label on one side only** is created on the other. Every Tail label is created in every repository the project connects.
- **A rename** onto a name the repository already uses links that GitHub label instead. A rename onto a name another Tail label has waits until someone renames one of them in Tail.
- **Deleting a label** on GitHub deletes it in Tail, takes it off every Tail issue, and deletes its copies in the project's other repositories. Deleting it in Tail deletes it on GitHub. The integration's **Deleted by sync** list records each label sync deleted in Tail.

## Assignees

Tail maps people only through accounts they [linked and proved](../guide/linked-accounts.md). It never matches people by email or name.

- **Assigning in Tail** assigns the person's linked GitHub account, when GitHub lets that account be assigned issues in the repository. If they have no linked account, or GitHub won't take it, the assignee stays in Tail only. The issue page says when the assignee has no linked account.
- **Assigning on GitHub** sets the Tail assignee when the login belongs to a linked member of the project. Tail keeps one assignee. Of several, it keeps the current Tail assignee if GitHub still has them, and otherwise takes the first linked member in alphabetical order.
- **Everyone else GitHub assigned** shows on the Tail issue as "Assigned on GitHub to @login", read-only. Changing the Tail assignee replaces only that one person on GitHub; the others stay. GitHub keeps at most 10 assignees.
- **A new link** pushes the synced issues it affects.

## Deleting and transferring issues

**Deleted on GitHub.** Tail deletes the Tail issue, deletes its copies in the project's other repositories, and adds it to the integration's **Deleted by sync** list. The **Issues** event brings the deletion within seconds. If that delivery is lost, the daily re-check finds it. Tail deletes only when GitHub answers that the issue is gone (`410 Gone`). A `404` can also mean an issue transferred to a repository the app can't see, so Tail unlinks the issue and keeps it. [Recovery](recovery.md#deletions-and-transfers) lists what never deletes anything.

**Deleted in Tail.** Tail asks GitHub to delete the issue with the GraphQL `deleteIssue` mutation. GitHub documents no app permission for it, so expect a refusal. When GitHub refuses, Tail:

1. Closes the GitHub issue as not planned.
2. Adds the comment "This issue was deleted in Tail. GitHub did not let Tail delete it, so Tail closed it instead."
3. Remembers the refusal for that repository and doesn't try to delete there again until the app's permissions change on GitHub or you resume sync.
4. Adds the issue to **Deleted by sync** as one it could not delete.

The delete dialog lists each synced copy and what will happen to it. Before any refusal it says "Deletes acme/app#12 on GitHub. If GitHub refuses the Tail app, Tail closes it as not planned with a comment instead." After a refusal it says "GitHub does not let the Tail app delete issues, so acme/app#12 will be closed as not planned with a comment."

**Transferred on GitHub.** When an issue moves to another repository the Tail project connects, its link, its comments' links, and its repository choice move with it, and the issue's activity shows a `sync.transferred` event. When it moves to a repository the app can see but the project doesn't connect, Tail unlinks it with a `sync.unlinked` event, keeps the Tail issue, and adds it to **Deleted by sync** as transferred. When it moves out of the app's reach, GitHub answers `404`, and Tail unlinks it and keeps it with no **Deleted by sync** entry.

## Milestones, due dates, and close reasons

- **Milestones** match by title. When an issue's milestone is missing on the other side, sync creates it there with its description, due date, and state. After that, each milestone's title, description, due date, and open or closed state sync both ways, merged against what both sides last agreed on, like issue fields. The **Milestone** event and every poll check them. A milestone deleted on GitHub is deleted in Tail, taken off its issues, deleted in the project's other repositories, and listed under **Deleted by sync**. Deleting a milestone in Tail deletes its GitHub copy.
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
- **Deleted issues are closed on GitHub instead**: GitHub refused the app's `deleteIssue` request. This is expected; see [Deleting and transferring issues](#deleting-and-transferring-issues). Tail stops trying in that repository once refused.
- **Link with GitHub ends on a GitHub error page**: the app has no Redirect URI for Tail, and someone pressed **I've added it** before adding it. Add it; see [Updating an older app](#updating-an-older-app).
- **"GitHub refused to show pull requests"**: the installation has not accepted the Pull requests permission. Issues keep syncing; accept the permission on GitHub to link pull requests.
- **"GitHub refused to show the repository's files"** when importing templates: the installation has not accepted the Contents permission. See [Updating an older app](#updating-an-older-app).
- **Webhook deliveries fail with 401**: the webhook secret in the app's settings on GitHub was changed. Remove the app from Tail and create it again, or set the secret back.
- **Rate limited**: each installation has its own GitHub budget. The job waits until it resets, and the error says when sync continues. The settings page shows the requests left. Tail keeps the last tenth of the budget in reserve, and polls use conditional requests, so an idle integration costs almost nothing.
- **GitHub unavailable**: jobs retry with backoff for about 16 minutes, then the next check catches up.
- **Stopped, "GitHub has no repository …"**: it was deleted, renamed, or moved, or removed from the installation. Links are kept. Fix it, then press **Resume**.
- **Webhooks are not arriving**: the settings page says why and lists the fix steps. Tail polls every minute until a delivery arrives. The app's **Advanced** settings on GitHub list each recent delivery and let you redeliver it.

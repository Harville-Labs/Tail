# GitLab

One integration links one Tail project to one GitLab project, on gitlab.com or on a self-managed GitLab. A team can keep working in GitLab while others use Tail: issues, comments, labels, milestones, due dates, weight, assignees, deletions, and on Premium and Ultimate blocking links sync both ways. A few fields stay in Tail because GitLab's API has nowhere to keep them. [What syncs](#what-syncs) lists every field. How the merge works is in [ADR 0002](../adr/0002-sync-by-three-way-merge.md).

Tail never copies anything private out of GitLab. It skips confidential issues, internal notes, and system notes (the "changed the title" and "added label" lines GitLab writes itself).

## 1. Give Tail an account of its own

Tail signs in to GitLab with an access token. Make it the token of an account that exists only for Tail, so everything Tail writes on GitLab is labeled as Tail and the token outlives anyone leaving the team. The integrations page has these steps under **How to create a service account**, with links to your GitLab filled in from the GitLab URL you type. Pick one:

**A service account** (recommended). GitLab's [service accounts](https://docs.gitlab.com/user/profile/service_accounts/) are users meant for automation.

1. On GitLab.com, an Owner of the top-level group opens the group, then **Settings → Service accounts → Add service account**. On self-managed GitLab, an administrator opens **Admin → Settings → Service accounts → Add service account**. Name it `Tail`.
2. On the account, open **⋮ → Manage access tokens → Add new token**, with the `api` scope.
3. Add the account to the project in **Manage → Members** with the **Maintainer** role.

**A regular user**, if your GitLab has no Service accounts page. An administrator adds a user named `tail-bot` (`<gitlab>/admin/users/new`). Signed in as tail-bot, create a [personal access token](https://gitlab.com/-/user_settings/personal_access_tokens) with the `api` scope (`<gitlab>/-/user_settings/personal_access_tokens` on self-managed). Add tail-bot to the project as a **Maintainer**.

**A project or group access token.** In the project's **Settings → Access tokens** (`<gitlab>/<project path>/-/settings/access_tokens`), add a token with the **Maintainer** role and the `api` scope. GitLab creates a bot user, named like `project_123_bot_…`, for it. Project and group access tokens need Premium or Ultimate on GitLab.com; self-managed GitLab has them on every tier. A group access token can reach every project in the group.

**Scope.** `api`. `read_api` is not enough, since Tail writes issues and comments.

**Role.** Maintainer, so Tail can add the project's webhook and check that GitLab still delivers to it. Planner or Reporter is enough to sync issues and comments: Planner is the smallest role that can edit other people's issues, close and reopen them, and change their labels. With those roles you add the webhook yourself (step 3) and Tail can't see whether GitLab disabled it. To link merge requests, the role must also be able to read them; if it can't, issues keep syncing and the integration says why.

**Deleting issues.** GitLab lets the Planner and Owner roles delete any issue. Since GitLab 18.10, other members can delete the issues they authored. With a Maintainer token, Tail can delete on GitLab only the issues it opened there, on GitLab 18.10 and later. For any other issue GitLab refuses, and Tail closes the issue with a comment instead ([Deleting and moving issues](#deleting-and-moving-issues)).

**Expiry.** GitLab requires an expiry date by default, at most 365 days away unless an administrator allows longer. Put a reminder in your calendar a week before. When the token expires, the integration stops with the error on its settings page until you save a new token there.

## 2. Connect the project in Tail

Open the project, then **Settings → Integrations** (`/projects/<KEY>/settings/integrations`), and fill in **Connect a GitLab project**. You need the owner or maintainer role.

- **GitLab URL**: leave empty for gitlab.com. For self-managed GitLab, use the address you open GitLab at, like `https://gitlab.example.com`, or `https://example.com/gitlab` when GitLab is served under a path. Tail adds `/api/v4` itself.
- **Project path**: the path after the host, like `group/project` or `group/subgroup/project`.
- **Access token**: the token from step 1. **Check token** signs in with it and shows the account and its role on the project, before anything is saved. Tail encrypts the token with `TAIL_SECRET_KEY` before storing it.
- **Import**: which GitLab issues come into Tail. **Open issues only** (the default), **Issues updated since a date**, or **All issues, open and closed**. Issues that are already linked always sync, so an imported issue that is later closed stays in step.
- **Selected by default for new issues**: when on, the new issue form starts with this project checked, and issues made through the API, MCP, Slack, Discord, or a feedback form without a choice go here too. Each issue Tail opens on GitLab carries a hidden `<!-- tail:<id> -->` line at the end of its description so a crash can't create it twice ([recovery](recovery.md)).

Tail checks the project right away and then every 5 minutes (every minute while webhooks are not arriving). The first check imports the issues the import setting covers, with their comments.

## 3. The webhook

Webhooks make changes on GitLab reach Tail within seconds instead of at the next 5-minute check. When you connect a project, Tail adds its webhook through GitLab's API, which needs the Maintainer role, and says so on the integrations page. If it can't, the page says why, and you add it by hand from the steps under **Webhook** on the integration. In the GitLab project, open **Settings → Webhooks → Add new webhook**:

- **URL**: the webhook URL shown under **Webhook** on Tail's integration, `https://<tail>/webhooks/gitlab/<integration id>`. GitLab must be able to reach it. A self-managed GitLab blocks webhooks to private addresses unless an administrator allows local network requests.
- **Secret token**: the secret token shown under **Webhook**. GitLab sends it in the `X-Gitlab-Token` header. Leave the signing token empty; Tail checks the secret token.
- **Trigger**: **Work item events** (called **Issues events** on older GitLab versions), **Comments**, **Merge request events**, and **Milestone events**. GitLab has **Milestone events** from version 18.2; on older versions, leave it out. Leave the confidential events off; Tail ignores them. When the token's role may manage webhooks, Tail turns on any of these triggers that its existing webhook lacks, such as **Milestone events** on a webhook an earlier Tail added, each time you save a new token or resume sync; it keeps the webhook's secret token. With a token that can't manage webhooks, tick the missing triggers in the webhook's settings on GitLab yourself. Without **Milestone events**, milestone changes made on GitLab reach Tail at the next 5-minute poll.
- **Enable SSL verification**: on.

Tail answers a delivery it queued with `202`, and one it ignores (a merge request comment, a confidential issue, a system note) with `200`. A wrong secret token gets `401` and an unknown integration id gets `404`. GitLab disables a webhook for a while after four failed deliveries in a row, and for good after forty, so fix a `401` or `404` soon and then re-enable the webhook with **Test**. Tail notices a disabled webhook from what the poll finds, and, when the token's role is Maintainer or higher, from GitLab's webhook settings, and shows it on the integration settings.

## What syncs

"Both ways" means a change on either side reaches the other, merged against the last copy both sides agreed on. A change made in Tail is sent to GitLab within seconds. A change made on GitLab arrives within seconds by webhook, or at the next 5-minute poll if the webhook was lost, unless the row says otherwise. GitLab sends no webhook for some changes, and the row says when those arrive.

| What                                                                   | Direction  | How                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Issue title                                                            | Both ways  | Merged field by field, like every issue field.                                                                                                                                                                                                                                                                                                         |
| Issue description                                                      | Both ways  | The hidden `<!-- tail:<id> -->` marker and the **Also tracked in** line are kept out of what Tail shows.                                                                                                                                                                                                                                               |
| Open or closed                                                         | Both ways  | From the status's [category](../guide/issues.md#statuses). Closing on GitLab moves the issue to the first Completed status. Reopening moves it to the first Unstarted status.                                                                                                                                                                          |
| Close reason                                                           | Tail only  | GitLab has no close reason. Closing in Tail as done or canceled closes the GitLab issue.                                                                                                                                                                                                                                                               |
| Labels on issues                                                       | Both ways  | Matched by name, ignoring case. A label on one side only is created on the other. Scoped labels like `priority::high` sync as plain names. GitLab's API splits label names at commas, so a Tail label with a comma in its name becomes several labels on GitLab.                                                                                       |
| Labels as objects: create, rename, recolor, description, delete        | Both ways  | Each Tail label is linked to GitLab's label by its id, so a rename stays a rename. GitLab sends no webhook for label changes, so GitLab's arrive at the next 5-minute poll, or sooner when an issue's labels change. Group labels are read-only. See [Labels](#labels).                                                                                |
| Milestones on issues                                                   | Both ways  | Matched by title. A milestone missing on one side is created there as a project milestone.                                                                                                                                                                                                                                                             |
| Milestones as objects: title, description, due date, state, and delete | Both ways  | For every project milestone an issue has used. On GitLab 18.2 and later, **Milestone events** bring a milestone closed, reopened, or deleted on GitLab within seconds. GitLab sends no event for an edit, so edits to a title, description, or due date arrive at the next 5-minute poll. On older GitLab, every milestone change arrives at the poll. |
| Due date on issues                                                     | Both ways  | On every tier.                                                                                                                                                                                                                                                                                                                                         |
| Estimate and weight                                                    | Both ways  | Tail's estimate syncs with GitLab's weight on Premium and Ultimate. GitLab Free has no weight, so the estimate stays in Tail.                                                                                                                                                                                                                          |
| Issue type                                                             | Tail only  | GitLab's types (issue, incident, test case, task) don't map onto Tail's bug, feature, task, and feedback, and its API can't change an issue to a task.                                                                                                                                                                                                 |
| Assignees                                                              | Both ways  | Through [linked accounts](../guide/linked-accounts.md) only. Tail has one assignee per issue; GitLab's other assignees show on the issue, read-only. GitLab Free keeps one assignee. See [Assignees](#assignees).                                                                                                                                      |
| Comments: create, edit, delete                                         | Both ways  | Each synced comment is linked to its copy, and an edit merges like a field: the later edit wins a conflict. **Comments** events bring new and edited comments. GitLab sends no event when a comment is deleted, so a deletion on GitLab arrives when Tail next reads the issue. See [When GitLab sends no event](#when-gitlab-sends-no-event).         |
| Issue deletion                                                         | Both ways  | An issue deleted on GitLab is deleted in Tail when Tail next reads it, since GitLab sends no event for a deletion. Deleting in Tail needs a role that may delete the issue; otherwise Tail closes it with a comment. See [Deleting and moving issues](#deleting-and-moving-issues).                                                                    |
| Issue move                                                             | To Tail    | A moved issue is unlinked and the Tail issue is kept, because GitLab's REST API doesn't say where it went. Tail has no move of its own.                                                                                                                                                                                                                |
| Parent                                                                 | Tail only  | GitLab's REST API can't set an issue's parent. See [Blocking links and sub-issues](#blocking-links-and-sub-issues).                                                                                                                                                                                                                                    |
| Blockers                                                               | Both ways  | As `is_blocked_by` issue links, on Premium and Ultimate. GitLab sends no event for link changes, so GitLab's arrive when Tail next reads the issue.                                                                                                                                                                                                    |
| Duplicates                                                             | Tail only  | GitLab's REST API can't mark an issue as a duplicate. Closing a duplicate in Tail closes the GitLab issue.                                                                                                                                                                                                                                             |
| Merge request links                                                    | To Tail    | Read from merge requests and their branches, and shown on the Tail issue. They move its status. See [Merge request links](#merge-request-links).                                                                                                                                                                                                       |
| Priority                                                               | Tail only  | GitLab issues have no priority field. A scoped label like `priority::high` syncs as a label.                                                                                                                                                                                                                                                           |
| Status beyond open or closed                                           | Tail only  | GitLab issues are only open or closed. The status's category decides which.                                                                                                                                                                                                                                                                            |
| Cycles                                                                 | Tail only  | GitLab's iterations need a paid tier. See [Cycles](../guide/cycles.md).                                                                                                                                                                                                                                                                                |
| Lock                                                                   | Not synced | Tail has no locked discussions.                                                                                                                                                                                                                                                                                                                        |
| Pin                                                                    | Not synced | Tail has no pinned issues.                                                                                                                                                                                                                                                                                                                             |
| Reactions                                                              | Not synced | Tail has no reactions.                                                                                                                                                                                                                                                                                                                                 |
| Attachments                                                            | Both ways  | As links only. The GitLab API can't upload files for Tail, so a synced description or comment links to the file in Tail, and readers on GitLab need a Tail account that can see the issue to open it. Files attached on GitLab stay on GitLab and show in Tail as links to it.                                                                         |
| Issue templates                                                        | To Tail    | Imported when you choose to. Tail never writes them. See [Import issue templates](#import-issue-templates).                                                                                                                                                                                                                                            |

### When GitLab sends no event

GitLab sends no webhook for label changes, deleted comments, deleted issues, or issue links. Those reach Tail as follows:

- **Labels**: at the next poll, every 5 minutes, which merges all labels first. An issue whose labels changed merges them sooner.
- **Deleted comments, deleted issues, and issue links**: when Tail next reads the issue. That happens when the issue is edited or commented on GitLab, when someone opens it in Tail, when it is edited in Tail, or at the daily re-check of each link.

## What to expect

- **Statuses.** Tail decides open and closed by the status's [category](../guide/issues.md#statuses), so renamed and added statuses sync the same way. Closing an issue on GitLab leaves it alone in Tail if it is already closed there, for example in a Canceled status, and reopening leaves it alone if it is already open. Issues imported from GitLab start in the first Triage status, or the first Completed status if they are closed.
- **Edits on both sides** to different fields keep both edits. When both sides change the same field, the later edit wins, and the issue's activity shows a `sync.conflict` event with both values (the description's text is not copied into the event).
- **Comments written on GitLab** show in Tail under the GitLab username, with no Tail author. Nobody can edit them in Tail, and only maintainers and owners can delete them. GitLab lets only the Maintainer and Owner roles change other people's comments, so with a lower role GitLab refuses to delete them. The comment then stays on GitLab, Tail stops syncing it and doesn't import it again, and **Deleted by sync** lists it. People in Tail edit and delete their own comments; see [Comments](../guide/issues.md#comments).
- **Confidential issues** are not imported. An issue made confidential after it synced stops syncing; the Tail copy stays as it was.
- **Edits a second apart**: GitLab has no conditional update. Tail re-reads an issue before and after writing it and merges again if it changed, recording a `sync.conflict` event. Only a same-field edit that lands in the round trip between that re-read and the write can be overwritten without one.
- **Pausing** stops all sync. Unpausing checks the project and pushes issues that changed in Tail while paused. Deletions made in Tail while paused wait and run within 15 minutes of resuming.
- **Resync now** runs the check at once; **Full resync** re-reads every issue in the import scope. What happens during outages, and how long until both sides agree again, is in [recovery.md](recovery.md).
- **Removing** the integration deletes its links. Issues, comments, labels, and milestones stay on both sides.

## Labels

Each Tail label is linked to one GitLab label in each connected project, by GitLab's label id. Every poll merges the project's labels with GitLab's first.

- **The first link** between a Tail label and a GitLab label with the same name takes GitLab's color and description.
- **A label on one side only** is created on the other, as a project label. Every Tail label is created in every GitLab project the Tail project connects.
- **Group labels** show in a project's labels but only the group can change them. Their Tail copies follow GitLab: an edit made in Tail is undone at the next poll. Tail refuses to delete a group label's copy and says why, because it would come back at the next poll and the deletion would take the label off the project's GitLab issues meanwhile. Delete the label in the group's labels on GitLab, and Tail deletes its copy at the next poll.
- **Descriptions** are at most 100 characters in Tail, to match GitHub. A longer GitLab description is read as its first 100 characters.
- **Providers keep no edit time for labels**, so Tail wins a field both sides changed.
- **Deleting a label** on GitLab deletes it in Tail, takes it off every Tail issue, and deletes its copies in the project's other repositories. Deleting it in Tail deletes it on GitLab. The integration's **Deleted by sync** list records each label sync deleted in Tail.

## Assignees

Tail maps people only through accounts they [linked and proved](../guide/linked-accounts.md). It never matches people by email or name.

- **Assigning in Tail** assigns the person's linked GitLab account, when that account is a member of the GitLab project, directly or through a group. If they have no linked account, or aren't a member, the assignee stays in Tail only. The issue page says when the assignee has no linked account.
- **Assigning on GitLab** sets the Tail assignee when the username belongs to a linked member of the Tail project. Tail keeps one assignee. Of several, it keeps the current Tail assignee if GitLab still has them, and otherwise takes the first linked member in alphabetical order.
- **Everyone else GitLab assigned** shows on the Tail issue as "Assigned on GitLab to @username", read-only. Changing the Tail assignee replaces only that one person on GitLab; the others stay.
- **GitLab Free** keeps one assignee per issue. When Tail sends more than one, GitLab keeps one of them, and Tail takes what GitLab kept as GitLab's list.
- **A new link** pushes the synced issues it affects.

## Deleting and moving issues

**Deleted on GitLab.** Tail deletes the Tail issue, deletes its copies in the project's other repositories, and adds it to the integration's **Deleted by sync** list. GitLab sends no event for a deletion, so this happens when Tail next reads the issue ([When GitLab sends no event](#when-gitlab-sends-no-event)). Tail deletes only when GitLab answers `404` for the issue while the project itself answers. [Recovery](recovery.md#deletions-and-transfers) lists what never deletes anything.

**Deleted in Tail.** Tail sends `DELETE /projects/:id/issues/:iid`. That needs the Planner or Owner role, or, since GitLab 18.10, an issue the token's account authored. When GitLab refuses, Tail:

1. Closes the GitLab issue.
2. Adds the comment "This issue was deleted in Tail. GitLab did not let Tail delete it, so Tail closed it instead."
3. Remembers the refusal for that project and doesn't try to delete there again until you save a new token or resume sync.
4. Adds the issue to **Deleted by sync** as one it could not delete.

The delete dialog lists each synced copy and what will happen to it. Before any refusal it says "Deletes group/app#12 on GitLab. If GitLab refuses Tail's token, Tail closes it with a comment instead." After a refusal it says "GitLab does not let Tail's token delete issues, so group/app#12 will be closed with a comment."

**Moved on GitLab.** GitLab closes the old issue and records the move, but its REST API doesn't name the new project. Tail unlinks the issue with a `sync.unlinked` event, keeps the Tail issue, and adds it to **Deleted by sync** as transferred. If the new project is connected to the same Tail project, its sync reads the moved issue like any other. One that Tail opened carries Tail's hidden marker, so it links back to the same Tail issue. One imported from GitLab has no marker, so it comes in as a new Tail issue when the import setting covers it.

## Milestones, due dates, and weight

| Field     | GitLab tier                                      |
| --------- | ------------------------------------------------ |
| Milestone | Free, Premium, and Ultimate (project milestones) |
| Due date  | Free, Premium, and Ultimate                      |
| Weight    | Premium and Ultimate                             |

- **Milestones** match by title. When an issue's milestone is missing on the other side, sync creates it there as a project milestone, with its description, due date, and state. After that, each milestone's title, description, due date, and open or closed state sync both ways, merged against what both sides last agreed on. A milestone deleted on GitLab is deleted in Tail, taken off its issues, deleted in the project's other repositories, and listed under **Deleted by sync**. Deleting a milestone in Tail deletes its GitLab copy. Group milestones are read by title, but Tail only creates, edits, and deletes project milestones.
- **Due dates** sync both ways.
- **Weight** syncs with Tail's estimate. GitLab Free returns no weight, so estimates stay in Tail. If GitLab ignores or refuses a weight Tail sends, Tail remembers that for the integration and stops sending it, without an error.
- **Close reasons**: GitLab has none. Closing on GitLab moves an issue to the first Completed status unless it is already closed, and closing in Tail, as done or canceled, closes it on GitLab.

## Blocking links and sub-issues

Tail syncs **Blocked by** relations as GitLab `is_blocked_by` issue links. Blocking links need GitLab Premium or Ultimate. On a tier without them, GitLab refuses the first one Tail adds, or stores it as "relates to". Tail then removes the link it added, remembers that this repository takes no blocking links, and keeps blocked-by relations in Tail only. Nothing needs setting up either way.

- **Both issues must be synced** to the same GitLab instance, in repositories connected to the same Tail project. Until the other issue is linked, the relation waits in Tail.
- **Links Tail doesn't know**, such as one to a project Tail doesn't connect, and plain "relates to" links are left alone.
- **When changes on GitLab arrive.** GitLab sends no webhook when someone adds or removes a link. A link change on GitLab reaches Tail the next time the issue syncs: when it is edited or commented on, when someone opens it in Tail, or at the daily re-check of each link. Reading the links costs one extra request each time Tail reads an issue, until GitLab has refused a blocking link.

Parents and sub-issues stay in Tail. GitLab's REST API has no way to set an issue's parent: an issue's children on GitLab are tasks, a separate kind of work item that only its GraphQL API reaches, and issues sit under epics only on Premium and Ultimate. Duplicates stay in Tail too, since the REST API can't mark an issue as one; closing a duplicate in Tail closes the GitLab issue.

## Several repositories in one project

A project can connect several repositories, on GitHub, GitLab, or both. Each issue lives in the repositories chosen for it:

- **A new issue** goes into the repositories checked in the new issue form, which starts with the ones marked **Selected by default for new issues**. With none checked it stays in Tail. The API and MCP take a `repositories` list; without one, and for issues from Slack, Discord, and feedback forms, the defaults apply.
- **An imported issue** stays in the repository it came from. Editing it in Tail never copies it into another one.
- **Also open in…** on the issue page opens an issue in another connected repository later. It needs the member role or higher.

When an issue is in two or more repositories, each copy's description ends with a line Tail manages, under a hidden `<!-- tail:copies -->` line, that links the other copies by full URL:

```text
Also tracked in: https://github.com/acme/api/issues/12, https://gitlab.com/acme/web/-/issues/5
```

Tail rewrites the line when a copy is added or the description is pushed, and strips it when reading, so it never shows in Tail. Edits above it sync as usual. GitLab and GitHub show the URLs as links.

A merge request in one repository can close an issue tracked in another: a closing keyword followed by `owner/name#12` or the issue's URL works for any repository connected to the project. References to repositories the project doesn't connect are ignored.

## Merge request links

A merge request is linked to a Tail issue when it refers to it:

- Its description uses a closing keyword on a synced issue of the same project, or of another repository connected to the Tail project: `close`, `closes`, `closed`, `closing`, `fix`, `fixes`, `fixed`, `fixing`, `resolve`, `resolves`, `resolved`, `resolving`, `implement`, `implements`, `implemented`, or `implementing`, lowercase or with a capital first letter, with an optional colon, followed by `#12`, `group/project#12`, or the issue's URL. One keyword can take a list: `Closes #1, #2 and issue #3`. The keyword closes the issue when the merge request merges, as GitLab does.
- A Tail key of this project, such as `TAIL-12`, appears in its title or description, or in any case in its source branch (`fix/tail-12-crash`). A key after a closing keyword (`Fixes TAIL-12`) closes the issue too.

The issue page, `GET /api/v1/issues/{key}`, and the MCP `get_issue` tool show each linked merge request with its title, its state (`open`, `draft`, `merged`, or `closed`), and whether it closes the issue. Closing keywords in commit messages are not read. A merge request that stops referring to an issue is unlinked.

When a link is new or its state changes, Tail moves the issue's status:

- A merge request that is ready for review (not a draft) moves an open issue to the first Review status. If the project has no Review status, it moves the issue to the first Started status instead.
- A merged merge request that closes the issue moves it to the first Completed status. GitLab also closes its own issue, and that sync lands on the same status, in either order.
- A draft, a merge request closed without merging, or a merged one that does not close the issue changes no status.
- An issue is never moved to an earlier category or out of a Completed or Canceled status, and a status you set by hand stays until the merge request changes again.

Each move shows in the issue's activity as the integration's, naming the merge request. Tail checks merge requests updated in the last 14 days when the integration starts, then those updated since each 5-minute check.

## Import issue templates

**Settings → Templates → Import from GitLab** reads the Markdown files in the project's `.gitlab/issue_templates` folder on the default branch, through the repository tree and files APIs. [Issue templates](../guide/templates.md#import-from-github-or-gitlab) says how they are read. The `api` scope covers this, and the Reporter role and above can read the repository. The Planner role can't, so with a Planner token the import page shows "GitLab refused to show the repository's files". Sync is unaffected either way.

## Troubleshooting

The integration's settings show its status and last error.

- **Stopped, "GitLab refused the token"**: the token expired, was revoked, lacks the `api` scope, or its role is below Planner. Save a new token under **New token**, which restarts sync, or press **Resume** once the token works again. Saving other settings does not restart a stopped integration.
- **"Tail could not add the webhook"**: the token's role is below Maintainer. Add the webhook by hand (step 3).
- **Deleted issues are closed on GitLab instead**: the token's role can't delete them. See **Deleting issues** in [step 1](#1-give-tail-an-account-of-its-own). Tail stops trying in that project once refused, and tries again after you save a new token or resume sync.
- **"GitLab returned HTTP 404"** on every check: the project path is wrong, or the token's bot or account is not a member of the project.
- **"GitLab refused to show merge requests"**: merge requests are turned off on the project, or the token's role can't read them. Issues keep syncing.
- **Webhook deliveries fail with 401**: the secret token on GitLab does not match the webhook secret on Tail's settings page.
- **Webhook deliveries fail with 404**: the URL's integration id is wrong, or the integration was removed.
- **Rate limited**: the job waits until the limit resets, and the error says when sync continues. The settings page shows the requests left. Tail keeps the last tenth of the budget in reserve, and polls use conditional requests, so an idle integration costs almost nothing.
- **GitLab unavailable**: jobs retry with backoff for about 16 minutes, then the next check catches up.
- **Stopped, "GitLab has no project …"**: it was deleted, renamed, or moved, or the token lost access. Links are kept. Fix it or save a new token, then press **Resume**.
- **Webhooks are not arriving**: the settings page says why and lists the fix steps. Tail polls every minute until a delivery arrives.

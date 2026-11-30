# Working with issues

## Statuses

Every issue has one status. Each project has its own list of statuses, and each status belongs to one of seven fixed categories. Tail works from the category, so renaming a status or adding one never changes how sync, pull requests, or triage treat its issues.

| Category      | Meaning                                                             | New projects start with |
| ------------- | ------------------------------------------------------------------- | ----------------------- |
| **Triage**    | New and reported issues wait here until someone accepts them.       | **Triage**              |
| **Backlog**   | Accepted issues nobody plans to start yet.                          | **Backlog**             |
| **Unstarted** | Planned work, ready to pick up. Reopened issues land here.          | **Todo**                |
| **Started**   | Work in progress.                                                   | **In progress**         |
| **Review**    | Waiting on review. A ready pull request moves its issue here.       | **In review**           |
| **Completed** | Finished. A merged pull request that closes an issue moves it here. | **Done**                |
| **Canceled**  | Closed without doing it: duplicates and won't-fix.                  | **Canceled**            |

Statuses in Completed and Canceled are closed. The rest are open. Maintainers and owners change the list in [**Settings → Statuses**](projects.md#statuses).

When Tail moves an issue on its own, it uses the category's default: the first status in that category. New issues, feedback, and issues imported from GitHub or GitLab start in the Triage default, unless you pick another status when you file one.

When a synced issue closes on GitHub as **not planned** (or as a duplicate), Tail moves it to the Canceled default; closed as completed, or on GitLab, which has no close reason, it moves to the Completed default. Either way an issue already in that category stays where it is. Canceling an issue in Tail closes the GitHub issue as not planned. When it reopens, Tail moves it to the Unstarted default unless it is already open. A linked pull or merge request that is ready for review moves the issue to the Review default, or to the Started default if the project has no Review status. When the pull request merges and closes the issue, Tail moves it to the Completed default. A pull request never moves an issue to an earlier category or out of a closed one.

Each issue also has a priority (none, low, medium, high, urgent), a type (bug, feature, task, feedback), an assignee, labels, and optionally a milestone, a due date, and an estimate. Those three are covered in [Milestones and planning](milestones.md). A project that runs [cycles](cycles.md) also puts issues in a cycle.

## Picking from long lists

Any list of more than eight choices, such as labels, statuses, milestones, assignees, cycles, repositories, or the issues you can pick as a parent, has a search field. Type to narrow the list and see the matching letters in bold. Use ++up++ and ++down++ to move, ++enter++ to choose, and ++esc++ to close. The list scrolls and stays inside the window. Fields that take several choices, like **Labels**, show them as chips and count the extra ones as "+3"; open the field to change them.

## The issue list

A project opens on its issue list, newest first. Filter by open or closed, status, priority, type, assignee, label, milestone, cycle, due date, text, or **Hierarchy** (issues with a parent, epics, or blocked issues), and sort by number or by due date. Filters live in the URL, so you can bookmark or share a filtered view. Save a set you use often as a [saved view](views.md). More issues load as you scroll.

## Bulk edit

Select issues on the issue list to change them together. Each row has a checkbox, shown when you point at or focus the row and on every row once one is selected.

- Click a checkbox to select one issue. ++shift++-click another to select every issue between them.
- With a row focused, ++x++ selects or deselects it and ++shift+x++ selects from the last issue you chose to it. ++esc++ clears the selection.
- **Select all N loaded** selects the issues on the page so far. Then **Select all N matching** selects every issue the filters match, across pages. A bulk action changes at most 1,000 issues; above that, narrow the filters.

The bar at the bottom shows how many are selected and sets **Status**, **Priority**, **Type**, **Assignee**, **Add label** and **Remove label**, **Milestone**, **Cycle** (when the project uses cycles), **Due date**, **Estimate**, or **Parent** on all of them. Owners also get **Delete**, which asks first, names the count, and lists what happens to the issues' synced copies ([Deleting an issue](#deleting-an-issue)).

A bulk action changes only the field you chose, whatever anyone else changed meanwhile. Each issue gets the same permission checks as a single edit: issues you may not change are left alone, and the result says so, like "Moved 23 issues to Done; 2 skipped: no permission". The result offers **Undo** for 10 seconds while the page is open. Undo puts back exactly the fields the action changed on exactly those issues, except a field someone changed again since. Deleting can't be undone.

Everything happens in one step: if anything fails partway, no issue changes. People who follow the issues get one inbox entry and one email for the whole action, like "Ada changed 23 issues: status to Done", not one per issue.

## The board

**Board** shows one column per status, grouped by category. A category's name shows above its columns when it adds something, so a lone **Triage** column has no second **Triage** heading above it. Move a card by dragging it, by focusing it and pressing ++shift+left++ or ++shift+right++, or with its **Move** menu. The move shows at once. If the server refuses it, the card goes back; if someone else changed the issue first, the board reloads and says so.

## Triage

**Triage** lists issues in any Triage status, including feedback from [website forms](feedback-forms.md). **Accept** moves an issue to the Backlog default and **Cancel** closes it in the Canceled default. Both can be undone from the message that appears, which puts the issue back in the status it had.

## The issue page

The header says where the issue came from: the web app, the API, MCP, Slack, Discord, a feedback form, or the GitHub or GitLab issue it was imported from.

- Click the title or description to edit it.
- Status, priority, type, assignee, labels, milestone, due date, and estimate save as you pick them. An overdue or soon-due date is marked.
- Comments and the activity history are below the description. [Comments](#comments) says who can edit and delete them.
- Linked GitHub or GitLab issues and pull or merge requests are listed with their state.
- Under the assignee, "Assigned on GitHub to @login" lists people the synced copy has as assignees besides the Tail assignee. It is read-only; see [Assignees on GitHub and GitLab](#assignees-on-github-and-gitlab).
- **Delete issue**, for owners, is described in [Deleting an issue](#deleting-an-issue).
- **Also open in…** opens the issue in another repository the project connects. It needs the member role or higher.
- **Parent**, **Sub-issues**, and **Relations** are described in [Sub-issues, epics, and relations](#sub-issues-epics-and-relations).
- **Email** switches between **Default**, **Watch**, and **Mute** to control whether the issue sends you [email](notifications.md). Under **Default**, it says whether you are participating.

If someone else saved the issue while you were editing, Tail refuses your edit rather than overwriting theirs and offers **Reload**.

## Sub-issues, epics, and relations

An issue can have a parent issue in the same project. An issue with sub-issues is an epic: its page lists them with their status and a progress bar of how many are closed, with their estimate totals when they have estimates, and the list and board show its count, like `1/3`. A sub-issue shows its parent's key. Sub-issues can have their own sub-issues; the page shows one level at a time.

- **Parent**, in the details, sets the parent from a searchable list of the project's issues. Once set, it links to the parent; its ✕ removes it, and ++shift+p++ opens the list to change it. Tail refuses a parent that is already below the issue, since that would make a loop.
- **Sub-issues** creates a new sub-issue from a title, or adds an existing issue as one.
- **Relations** relates the issue to another issue in any project you can read: it **blocks** it, is **blocked by** it, is a **duplicate of** it, or is **duplicated by** it. Each relation shows on both issues.

A blocked issue shows **Blocked** on the list and board while any issue blocking it is open. Marking an issue a duplicate closes it in the project's first Canceled status. Removing the relation reopens it in the status it had, unless someone has moved it since.

Changing the parent, sub-issues, or relations needs the member role or higher in the issue's project; relating to an issue in another project also needs read access there. Related issues in projects you can't read are left out, and the page says how many. These changes show in the activity history of both issues, in the inbox, and in email alerts.

With GitHub, parents sync as sub-issues and blockers as issue dependencies; with GitLab, blockers sync as blocking links on Premium and Ultimate, and parents stay in Tail. See [GitHub](../integrations/github.md#sub-issues-and-dependencies) and [GitLab](../integrations/gitlab.md#blocking-links-and-sub-issues).

## Choosing repositories

When a project is connected to GitHub or GitLab, the new issue form has a **Repositories** field that lists each connected repository. The ones marked **Selected by default for new issues** in the integration settings start chosen. Sync opens the issue in each chosen repository; with none chosen, it stays in Tail. An issue imported from a repository stays there and is not copied into the others.

When an issue is in more than one repository, each copy's description ends with a line listing the other copies, so people on GitHub or GitLab can find them. Tail keeps that line up to date and leaves it out of the description you see in Tail. Details are in [GitHub](../integrations/github.md#several-repositories-in-one-project) and [GitLab](../integrations/gitlab.md#several-repositories-in-one-project).

## Live updates

The list, board, triage, and issue pages update on their own when someone changes an issue or comments, whether in Tail, through the API, or by sync. An epic's page updates when one of its sub-issues changes, and a blocked issue's page when its blocker does. Every project page also updates when someone changes the project's statuses. Text you are typing, an open menu, and issues you loaded by scrolling are kept.

Opening an issue page also checks its linked GitHub or GitLab issue, at most every 30 seconds, so a change made there shows even if its webhook was lost.

## Comments

Anyone with the reporter role or higher can comment. Comments are Markdown, like descriptions.

- **Edit** your own comment from its **Edit** button. An edited comment says "edited", with the time on hover. You need the reporter role or higher. Nobody can edit someone else's comment.
- **Delete** your own comment, or, as a maintainer or owner, anyone's. Tail asks first. Deleting can't be undone.

In a synced project, an edit or deletion reaches the comment's copies on GitHub and GitLab, and edits and deletions made there reach Tail. When the same comment changes on both sides, the later edit wins. A comment written on GitHub or GitLab shows the person's GitHub or GitLab name and has no Tail author, so nobody can edit it in Tail and only maintainers and owners can delete it. GitLab sends no event when a comment is deleted there, so that deletion reaches Tail the next time Tail reads the issue ([GitLab](../integrations/gitlab.md#when-gitlab-sends-no-event)). If GitHub or GitLab refuses to delete a copy, as GitLab does for another person's comment when Tail's token has a role below Maintainer, the copy stays there, Tail stops syncing it and never imports it again, and the integration's **Deleted by sync** list names it.

## Deleting an issue

Owners delete an issue from **Delete issue** on its page, or several with **Delete** on the [bulk edit](#bulk-edit) bar. Deleting removes the issue with its comments and attachments, and can't be undone.

When the issue is synced, the confirm dialog lists each copy on GitHub or GitLab and what will happen to it:

- "Deletes acme/app#12 on GitHub. If GitHub refuses the Tail app, Tail closes it as not planned with a comment instead." GitLab copies say the same with "Tail's token" and without "as not planned".
- "GitHub does not let the Tail app delete issues, so acme/app#12 will be closed as not planned with a comment." Tail says this once GitHub or GitLab has refused a deletion in that repository, until the GitHub App's permissions change, a new GitLab token is saved, or sync is resumed.
- "Sync with acme/app is paused or stopped, so this happens once it resumes." This is added to a copy whose sync is paused or stopped.

An issue deleted on GitHub or GitLab is deleted in Tail too. Details are in [GitHub](../integrations/github.md#deleting-and-transferring-issues), [GitLab](../integrations/gitlab.md#deleting-and-moving-issues), and [recovery](../integrations/recovery.md#deletions-and-transfers).

## Assignees on GitHub and GitLab

An issue has one assignee in Tail. In a synced project, the assignee syncs through [linked accounts](linked-accounts.md): assigning someone in Tail assigns their linked GitHub or GitLab account, and assigning a linked account there assigns its Tail user. When the assignee has no linked account for a provider the issue syncs with, the issue page says so, and that provider doesn't show them as assignee.

GitHub and GitLab can assign several people. Tail keeps one of them as its assignee and lists the rest as "Assigned on GitHub to @login" or "Assigned on GitLab to @username" under the assignee. These rows are read-only: change those assignments on GitHub or GitLab. Changing the Tail assignee leaves them alone.

## Fields that stay in Tail

Some fields have nowhere to go on GitHub or GitLab, so sync never sends or clears them:

| Field                              | Why it stays in Tail                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Priority                           | GitHub and GitLab issues have no priority field.                                                                          |
| Status                             | GitHub and GitLab issues are only open or closed. The status's [category](#statuses) decides which, and the close reason. |
| Cycle                              | GitHub keeps iterations on Projects boards, and GitLab's need a paid tier. See [Cycles](cycles.md).                       |
| Due date, with GitHub              | GitHub issues have no due date. GitLab's sync.                                                                            |
| Estimate, with GitHub              | GitHub issues have no estimate. GitLab's weight syncs on Premium and Ultimate.                                            |
| Type, with GitLab                  | GitLab's issue types don't match Tail's. GitHub's organization issue types sync by name.                                  |
| Parent and duplicates, with GitLab | GitLab's REST API can't set either. Blockers sync on Premium and Ultimate.                                                |

The full lists are in [What syncs with GitHub](../integrations/github.md#what-syncs) and [What syncs with GitLab](../integrations/gitlab.md#what-syncs).

## Writing descriptions and comments

Descriptions and comments are Markdown. Raw HTML shows as text, and links work only for `http`, `https`, and `mailto` addresses.

Attach screenshots, GIFs, videos, and other files by pasting them, dropping them on the editor, or choosing **Attach files**. Each file uploads at once and its Markdown goes in at the cursor: images show inline, videos play under the text, and other files are listed as downloads. The default size limit is 25 MiB per file; the instance's operator can change it with `ATTACHMENT_MAX_BYTES`.

## Keyboard shortcuts

| Keys                              | Action                                                  |
| --------------------------------- | ------------------------------------------------------- |
| ++c++                             | New issue, in the current project                       |
| ++slash++                         | Search issues                                           |
| ++g++ then ++i++, ++b++, or ++t++ | Go to the issue list, board, or triage                  |
| ++g++ then ++n++ or ++m++         | Go to the inbox or My issues                            |
| ++question++                      | Show the shortcuts                                      |
| ++shift+p++                       | Set the parent, on an issue page                        |
| ++shift+left++ / ++shift+right++  | Move the focused board card one column                  |
| ++x++                             | Select or deselect the focused issue, on the issue list |
| ++shift+x++                       | Select from the last chosen issue to the focused one    |
| ++esc++                           | Clear the selection                                     |

Press ++question++ for the full list, grouped by where each shortcut works. Shortcuts are off while you type in a field or a menu is open. The inbox has its own keys; see [Inbox and My issues](inbox.md#inbox).

## Theme

The user menu offers System, Light, and Dark. The choice is saved in your browser.

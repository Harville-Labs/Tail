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

Each issue also has a priority (none, low, medium, high, urgent), a type (bug, feature, task, feedback), an assignee, labels, and optionally a milestone, a due date, and an estimate. Those three are covered in [Milestones and planning](milestones.md).

## The issue list

A project opens on its issue list, newest first. Filter by open or closed, status, priority, type, assignee, label, milestone, due date, or text, and sort by number or by due date. Filters live in the URL, so you can bookmark or share a filtered view. More issues load as you scroll.

## The board

**Board** shows one column per status, grouped under its category. Move a card by dragging it, by focusing it and pressing ++shift+left++ or ++shift+right++, or with its **Move** menu. The move shows at once. If the server refuses it, the card goes back; if someone else changed the issue first, the board reloads and says so.

## Triage

**Triage** lists issues in any Triage status, including feedback from [website forms](feedback-forms.md). **Accept** moves an issue to the Backlog default and **Cancel** closes it in the Canceled default. Both can be undone from the message that appears, which puts the issue back in the status it had.

## The issue page

The header says where the issue came from: the web app, the API, MCP, Slack, Discord, a feedback form, or the GitHub or GitLab issue it was imported from.

- Click the title or description to edit it.
- Status, priority, type, assignee, labels, milestone, due date, and estimate save as you pick them. An overdue or soon-due date is marked.
- Comments and the activity history are below the description.
- Linked GitHub or GitLab issues and pull or merge requests are listed with their state.
- **Also open in…** opens the issue in another repository the project connects. It needs the member role or higher.
- **Watch** or **Mute** controls whether the issue sends you [email](notifications.md).

If someone else saved the issue while you were editing, Tail refuses your edit rather than overwriting theirs and offers **Reload**.

## Choosing repositories

When a project is connected to GitHub or GitLab, the new issue form lists each connected repository with a checkbox. The ones marked **Selected by default for new issues** in the integration settings start checked. Sync opens the issue in each checked repository; with none checked, it stays in Tail. An issue imported from a repository stays there and is not copied into the others.

When an issue is in more than one repository, each copy's description ends with a line listing the other copies, so people on GitHub or GitLab can find them. Tail keeps that line up to date and leaves it out of the description you see in Tail. Details are in [GitHub](../integrations/github.md#several-repositories-in-one-project) and [GitLab](../integrations/gitlab.md#several-repositories-in-one-project).

## Live updates

The list, board, triage, and issue pages update on their own when someone changes an issue or comments, whether in Tail, through the API, or by sync. Every project page also updates when someone changes the project's statuses. Text you are typing, an open menu, and issues you loaded by scrolling are kept.

Opening an issue page also checks its linked GitHub or GitLab issue, at most every 30 seconds, so a change made there shows even if its webhook was lost.

## Writing descriptions and comments

Descriptions and comments are Markdown. Raw HTML shows as text, and links work only for `http`, `https`, and `mailto` addresses.

Attach screenshots, GIFs, videos, and other files by pasting them, dropping them on the editor, or choosing **Attach files**. Each file uploads at once and its Markdown goes in at the cursor: images show inline, videos play under the text, and other files are listed as downloads. The default size limit is 25 MiB per file; the instance's operator can change it with `ATTACHMENT_MAX_BYTES`.

## Keyboard shortcuts

| Keys                              | Action                                 |
| --------------------------------- | -------------------------------------- |
| ++c++                             | New issue, in the current project      |
| ++slash++                         | Search issues                          |
| ++g++ then ++i++, ++b++, or ++t++ | Go to the issue list, board, or triage |
| ++g++ then ++n++ or ++m++         | Go to the inbox or My issues           |
| ++question++                      | Show the shortcuts                     |
| ++shift+left++ / ++shift+right++  | Move the focused board card one column |

Shortcuts are off while you type in a field or a menu is open. The inbox has its own keys; see [Inbox and My issues](inbox.md#inbox).

## Theme

The user menu offers System, Light, and Dark. The choice is saved in your browser.

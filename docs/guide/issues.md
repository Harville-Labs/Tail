# Working with issues

## Statuses

Every issue has one status. In board order:

| Status          | Meaning                                                  |
| --------------- | -------------------------------------------------------- |
| **Triage**      | New and not yet looked at. Issues start here by default. |
| **Backlog**     | Accepted, not planned yet.                               |
| **Todo**        | Planned.                                                 |
| **In progress** | Someone is working on it.                                |
| **In review**   | A change is waiting for review.                          |
| **Done**        | Finished. Closed.                                        |
| **Canceled**    | Won't be done. Closed.                                   |

GitHub and GitLab only know open and closed. When a synced issue closes there, Tail moves it to Done unless it was already closed; when it reopens, Tail moves it to Todo unless it was already open. A linked pull or merge request moves the issue to In review when it opens and to Done when it merges and closes the issue. Tail never moves an issue backwards because of a pull request.

Each issue also has a priority (none, low, medium, high, urgent), a type (bug, feature, task, feedback), an assignee, and labels.

## The issue list

A project opens on its issue list, newest first. Filter by open or closed, status, priority, type, assignee, label, or text. Filters live in the URL, so you can bookmark or share a filtered view. More issues load as you scroll.

## The board

**Board** shows one column per status. Move a card by dragging it, by focusing it and pressing ++shift+left++ or ++shift+right++, or with its **Move** menu. The move shows at once. If the server refuses it, the card goes back; if someone else changed the issue first, the board reloads and says so.

## Triage

**Triage** lists issues in Triage, including feedback from [website forms](feedback-forms.md). **Accept** moves an issue to Backlog and **Cancel** closes it as Canceled. Both can be undone from the message that appears.

## The issue page

The header says where the issue came from: the web app, the API, MCP, Slack, Discord, a feedback form, or the GitHub or GitLab issue it was imported from.

- Click the title or description to edit it.
- Status, priority, type, assignee, and labels save as you pick them.
- Comments and the activity history are below the description.
- Linked GitHub or GitLab issues and pull or merge requests are listed with their state.
- **Watch** or **Mute** controls whether the issue sends you [email](notifications.md).

If someone else saved the issue while you were editing, Tail refuses your edit rather than overwriting theirs and offers **Reload**.

## Live updates

The list, board, triage, and issue pages update on their own when someone changes an issue or comments, whether in Tail, through the API, or by sync. Text you are typing, an open menu, and issues you loaded by scrolling are kept.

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
| ++question++                      | Show the shortcuts                     |
| ++shift+left++ / ++shift+right++  | Move the focused board card one column |

Shortcuts are off while you type in a field or a menu is open.

## Theme

The user menu offers System, Light, and Dark. The choice is saved in your browser.

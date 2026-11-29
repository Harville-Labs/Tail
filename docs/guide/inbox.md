# Inbox and My issues

The **Inbox** and **My issues** pages sit at the top of the sidebar. Start your day there: they show what changed on the issues that concern you, across every project you belong to, without waiting for email or chat.

## Inbox

The inbox (`/inbox`, or ++g++ then ++n++) lists updates on issues that concern you, grouped by issue with the most recent first. Each line says who did what and when, and why you got it:

| Reason    | You get it because                                   |
| --------- | ---------------------------------------------------- |
| Mentioned | someone `@mentioned` you in a new issue or comment   |
| Assigned  | you are assigned the issue, or were just assigned it |
| Reported  | you opened the issue                                 |
| Commented | you commented on the issue                           |
| Watching  | you chose **Watch** on the issue                     |

Updates are new issues, comments, and changes to status, assignee, milestone, due date, or cycle: the same events that can send email. Title, label, priority, and estimate edits, and issues that sync imports from GitHub or GitLab, add nothing.

The inbox follows these rules whatever email level you chose:

- You never get an entry for your own change.
- **Mute** on an issue stops its entries except mentions.
- Projects you Watch don't fill the inbox; Watch a project to get its email at the **All activity** level instead.
- The email a feedback form reporter left never appears in an entry.

Unread issues are bold, and the sidebar shows how many unread entries you have. Both update live while the page is open.

Open an issue from the inbox to mark its entries read. **Mark all read**, shown while something is unread, marks everything read. **Archive** hides an issue's entries until something new happens on it.

| Keys          | Action                          |
| ------------- | ------------------------------- |
| ++j++ / ++k++ | Next or previous issue          |
| ++enter++     | Open the issue and mark it read |
| ++e++         | Archive the issue               |
| ++shift+i++   | Mark all read                   |

The page shows the latest 200 entries. Archive issues you're done with to see older ones.

### What is kept, and for how long

Tail keeps one entry per person per update: which issue, which update, why you got it, and when you read or archived it. It never copies the comment or issue text into the entry. Read entries, archived ones included, are deleted 90 days after the update, by a job that runs once a day. Unread entries are kept until you read them. Entries are deleted with their issue, and with your account.

## My issues

My issues (`/my-issues`, or ++g++ then ++m++) lists issues across every project you belong to, most recently updated first, in four tabs:

| Tab              | Shows                                          |
| ---------------- | ---------------------------------------------- |
| Assigned to me   | issues assigned to you                         |
| Reported by me   | issues you opened                              |
| Subscribed       | issues you Watch or were mentioned on          |
| Recently updated | all of the above, plus issues you commented on |

The tabs filter like the project issue list: open or closed, priority, type, label, and text. Filters are in the address, so a filtered tab can be bookmarked. Status and assignee filters aren't offered, since they differ between projects.

A mention counts toward **Subscribed** while its inbox entry exists, so a mention you read more than 90 days ago drops out of the tab. Watch the issue to keep it there.

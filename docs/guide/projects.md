# Projects and roles

Everything in Tail belongs to a project. A project has a key, its members and their roles, labels, issue templates, intake keys, integrations, and chat channels.

## Create a project

Any signed-in user can choose **New project** and becomes the project's owner. The key is 2 to 10 letters and prefixes every issue number, so issues in `WEB` are `WEB-1`, `WEB-2`, and so on. It fills in from the name until you edit it.

**Projects** lists the projects you belong to. Instance admins see every project.

## Members

Owners manage members in **Settings → Members and roles**. Under **Add a member**, pick a person and a role, then choose **Add member**:

- Click the **Person** field to see the most recently active people who have a Tail account and aren't in the project yet. Type to search their names and emails. The search ignores case and matches loosely, so `ada lv` finds Ada Lovelace. Use the arrow keys and Enter, or click.
- People with a pending invite to the project are marked **Invited**.
- To add someone who has no account, type their full email and choose **Invite** by email. Tail emails them an invite link if the instance has [email](../self-hosting/email.md) set up. Without email, the picker says so, and they need to sign up first. The invite shows under **Pending invites** until it is accepted, and you can revoke it there.

Only people who can manage members can see the list of the instance's users.

Change someone's role from the menu beside their name. A project always keeps at least one owner, so the last owner can't be demoted or removed.

## Roles

From most to least access:

| Role           | Can                                                                                                                                                                          |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Owner**      | Everything a maintainer can, plus delete issues (one at a time or in bulk), manage members, and change the project's name and description.                                   |
| **Maintainer** | Everything a member can, plus delete anyone's comments, and manage labels, statuses, milestones, cycles, issue templates, intake keys, integrations, and chat notifications. |
| **Member**     | Everything a reporter can, plus edit any field of any issue, put issues in cycles, triage, bulk edit, and manage shared [saved views](views.md).                             |
| **Reporter**   | Read, file issues, comment, edit and delete their own comments, and edit the title and description of issues they filed.                                                     |
| **Viewer**     | Read issues and comments.                                                                                                                                                    |

Deleting an issue or a comment in a synced project deletes its copies on GitHub and GitLab too, and the confirm dialog lists each copy and what will happen to it. Nobody edits another person's comment.

Roles apply everywhere: the web app, the [API](../api.md), [MCP](../mcp.md), and chat commands. An API token can be read-only, which limits it to reading whatever the role allows. The full permission table is in [Architecture](../architecture.md#roles).

### Instance admins

The first account on an instance is its admin. Admins see and manage every project and change other users' instance role from **Instance admin** in the user menu. Tail keeps at least one admin. Its **Sign-in** tab shows how sign-in is configured.

## Project settings

Maintainers and owners see **Settings**:

| Tab                   | What it holds                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **General**           | Name and description.                                                                                                                                                                                |
| **Members and roles** | Members, roles, and pending invites.                                                                                                                                                                 |
| **Labels**            | Label names, colors, and descriptions. Labels sync with GitHub and GitLab, including renames and deletions ([GitHub](../integrations/github.md#labels), [GitLab](../integrations/gitlab.md#labels)). |
| **Statuses**          | The project's workflow statuses, grouped by category. See [Statuses](#statuses).                                                                                                                     |
| **Cycles**            | Whether the project runs cycles, their length, start day, how many are kept ahead, and the cooldown. See [Cycles](cycles.md).                                                                        |
| **Templates**         | Issue templates that prefill new issues, and importing them from GitHub or GitLab. See [Issue templates](templates.md).                                                                              |
| **Intake keys**       | Public keys for website feedback forms. See [Feedback forms](feedback-forms.md).                                                                                                                     |
| **Integrations**      | GitHub and GitLab sync. See [GitHub](../integrations/github.md) and [GitLab](../integrations/gitlab.md).                                                                                             |
| **Notifications**     | Slack channels and Discord webhooks that hear about issues. See [Slack](../integrations/slack.md) and [Discord](../integrations/discord.md).                                                         |

## Statuses

**Settings → Statuses** lists the project's statuses under their categories, in board order. What each category means is in [Working with issues](issues.md#statuses). Maintainers and owners manage it.

- **Add status** in a category adds a status at the end of that category. Names are unique in a project, ignoring case, up to 40 characters, and may not contain a comma.
- **Edit** renames a status or changes its color.
- Drag a status by its handle to reorder it within its category, or focus the handle and press ++up++ or ++down++. Statuses can't move to another category.
- The first status in a category is its default, marked **Default**. Tail moves issues to the default when it acts on its own: new issues, sync, pull requests, and triage.
- **Delete** removes a status. If issues are in it, choose a status in the same project to move them to. Moving an issue between an open and a closed status sets or clears its closed date, records the change in its activity, and syncs the change to GitHub or GitLab.

Each project keeps at least one status in Triage, Backlog, Unstarted, Completed, and Canceled, so the last status in one of those can't be deleted. Started and Review may be empty.

Renaming a status doesn't rewrite history. The issue activity shows the name a status had when the change happened.

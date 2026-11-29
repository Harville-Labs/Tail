# Projects and roles

Everything in Tail belongs to a project. A project has a key, its members and their roles, labels, intake keys, integrations, and chat channels.

## Create a project

Any signed-in user can choose **New project** and becomes the project's owner. The key is 2 to 10 letters and prefixes every issue number, so issues in `WEB` are `WEB-1`, `WEB-2`, and so on. It fills in from the name until you edit it.

**Projects** lists the projects you belong to. Instance admins see every project.

## Members

Owners manage members in **Settings → Members and roles**. **Add a member** takes an email address and a role:

- If the address has a Tail account, that person joins at once.
- If it doesn't and the instance has [email](../self-hosting/email.md) set up, Tail emails an invite link. The invite shows under **Pending invites** until it is accepted, and you can revoke it there.

Change someone's role from the menu beside their name. A project always keeps at least one owner, so the last owner can't be demoted or removed.

## Roles

From most to least access:

| Role           | Can                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| **Owner**      | Everything a maintainer can, plus delete issues, manage members, and change the project's name and description. |
| **Maintainer** | Everything a member can, plus manage labels, intake keys, integrations, and chat notifications.                 |
| **Member**     | Everything a reporter can, plus edit any field of any issue and triage.                                         |
| **Reporter**   | Read, file issues, comment, and edit the title and description of issues they filed.                            |
| **Viewer**     | Read issues and comments.                                                                                       |

Roles apply everywhere: the web app, the [API](../api.md), [MCP](../mcp.md), and chat commands. An API token can be read-only, which limits it to reading whatever the role allows. The full permission table is in [Architecture](../architecture.md#roles).

### Instance admins

The first account on an instance is its admin. Admins see and manage every project and change other users' instance role from **Instance admin** in the user menu. Tail keeps at least one admin. Its **Sign-in** tab shows how sign-in is configured.

## Project settings

Maintainers and owners see **Settings**:

| Tab                   | What it holds                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **General**           | Name and description.                                                                                                                        |
| **Members and roles** | Members, roles, and pending invites.                                                                                                         |
| **Labels**            | Label names and colors. Labels sync with GitHub and GitLab by name.                                                                          |
| **Intake keys**       | Public keys for website feedback forms. See [Feedback forms](feedback-forms.md).                                                             |
| **Integrations**      | GitHub and GitLab sync. See [GitHub](../integrations/github.md) and [GitLab](../integrations/gitlab.md).                                     |
| **Notifications**     | Slack channels and Discord webhooks that hear about issues. See [Slack](../integrations/slack.md) and [Discord](../integrations/discord.md). |

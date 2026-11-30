# MCP server

Tail serves the [Model Context Protocol](https://modelcontextprotocol.io) at `/mcp`, so an AI assistant can find, file, and update issues for you. It uses the streamable HTTP transport in stateless mode: every request is a `POST` of JSON-RPC, and Tail keeps no MCP session between requests. `GET` and `DELETE` answer `405`.

## Authentication

Send a personal API token, the same kind the REST API uses:

```
Authorization: Bearer tail_pat_...
```

A request without a token, or with an unknown, expired, or revoked one, gets `401` with a `WWW-Authenticate: Bearer` header. Tail doesn't offer OAuth for MCP; configure the header in your client as shown below.

The tools act as you. You see the projects you belong to, and your project role decides what you can do ([roles](guide/projects.md#roles)). A tool your role doesn't allow answers with an error that says so. A read-only token lists only the tools that read, and not `list_integrations`, `list_intake_keys`, or `list_importable_templates`, whose maintainer permissions need a write token.

## Tools

Tools take the names people use, not ids:

- `project` is a project key like `TAIL`, and `key` an issue key like `TAIL-12`. `search_issues` without `project` searches every project you belong to.
- `status` is a status name from `list_statuses`, such as `In progress`, matched ignoring case. Each project has its own statuses. A status in the completed or canceled category closes an issue.
- `assignee` is `me`, `none`, or a project member's email or exact name. Mention someone in a body or comment as `@email` or `@NameWithoutSpaces`, like `@AdaLovelace`.
- `labels`, `milestone`, and `template` are names or titles that exist in the project. An unknown one is an error that lists the ones that exist.
- `cycle` is `current` (the cycle whose dates contain today in UTC) or a cycle number from `list_cycles`. Only the current and upcoming cycles take issues, and the project must have [cycles](guide/cycles.md) on.
- `due_date` is a date like `2026-12-01`, and `estimate` whole points from 0 to 1000. In create and update tools, `null` clears a field.
- A saved `view` is a view name from `list_views` (looked up in `project`, or in My issues without one) or its id.
- `filter`, in `create_view`, `update_view`, and `bulk_update_issues`, is the list page's filters by name: `text`, `state` (`open`, `closed`, or `all`), `status`, `priority`, `type`, `assignee`, `label`, `milestone`, `cycle`, `due`, `is` (`sub-issue`, `epic`, `blocked`), and `sort`.

Each result has a short text summary and the same data as `structuredContent`. An error is marked `isError`, starts with a label (`Not found`, `Not allowed`, `Conflict`, `Invalid input`, or `Too large`), and carries `{ "error": { "code", "message" } }` as `structuredContent`. Tools that only read are marked `readOnlyHint`. Tools that overwrite or delete, such as `update_issue`, `bulk_update_issues`, and every `delete_` tool, are marked `destructiveHint`.

### Projects and people

| Tool             | Who    | Does                                                                                              |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------- |
| `list_projects`  | anyone | Your projects, each with its key and your role.                                                   |
| `get_project`    | anyone | A project's description, connected repositories, whether cycles are on, and whether you watch it. |
| `list_members`   | anyone | Members with name, email, and role.                                                               |
| `create_project` | anyone | Creates a project with you as owner.                                                              |
| `update_project` | owner  | Renames a project or changes its description.                                                     |
| `watch_project`  | anyone | Turns watching on or off. With your email level at "all", you get email about every change.       |

### Issues

| Tool                       | Who      | Does                                                                                                                                                                 |
| -------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_issues`            | anyone   | Issues matching `text`, `state`, `status`, `priority`, `type`, `assignee`, `labels` (all must match), `milestone`, `cycle`, `due`, `hasParent`, `epic`, `blocked`.   |
| `get_issue`                | anyone   | Fields, description, comments, parent and sub-issues, relations, repositories and who else is assigned there, pull requests, and the `version` `update_issue` needs. |
| `create_issue`             | reporter | Creates an issue, optionally from a `template`, under a `parent`, and in `repositories` like `["acme/app"]` (`[]` keeps it in Tail).                                 |
| `update_issue`             | member   | Changes fields. Needs `version`; if the issue changed since, nothing is saved and the error names the current version. A reporter may change their own issues.       |
| `delete_issue`             | owner    | Deletes an issue for good, and its synced copies (closed instead, as not planned on GitHub, where the provider refuses).                                             |
| `add_comment`              | reporter | Adds a Markdown comment.                                                                                                                                             |
| `edit_comment`             | reporter | Replaces the text of your own comment, named by issue key and its number in `get_issue`. Synced copies get the new text.                                             |
| `delete_comment`           | reporter | Deletes your own comment, or anyone's as a maintainer or owner, and its synced copies.                                                                               |
| `list_issue_activity`      | anyone   | The timeline: who changed what, and when.                                                                                                                            |
| `watch_issue`              | anyone   | `watch`, `mute`, or `default`.                                                                                                                                       |
| `open_issue_in_repository` | member   | Also opens the issue in another connected repository.                                                                                                                |
| `set_parent`               | member   | Makes an issue a sub-issue, or top-level with `parent: null`.                                                                                                        |
| `add_relation`             | member   | `blocks`, `blocked_by`, `duplicate_of`, or `duplicated_by`. `duplicate_of` closes the issue as canceled.                                                             |
| `remove_relation`          | member   | Removes a relation. Removing `duplicate_of` reopens the issue in the status it had.                                                                                  |
| `list_attachments`         | anyone   | Files on an issue and its comments, with URLs that need the same token.                                                                                              |
| `add_attachment`           | reporter | Uploads a base64 file of at most `ATTACHMENT_MAX_BYTES` and returns Markdown to put in a body or comment.                                                            |

### Workflow and planning

| Tool                                                       | Who        | Does                                                                                                                                                |
| ---------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_labels`, `list_statuses`                             | anyone     | A project's labels, and its statuses in board order with their categories.                                                                          |
| `create_label`, `update_label`, `delete_label`             | maintainer | Manage labels by name.                                                                                                                              |
| `create_status`, `update_status`, `delete_status`          | maintainer | Add a status to a category, rename or move it (`position`), or delete it, moving its issues to `move_to`.                                           |
| `list_milestones`                                          | anyone     | Milestones with due dates and progress.                                                                                                             |
| `create_milestone`, `update_milestone`, `delete_milestone` | maintainer | Manage milestones by title; `state: closed` closes one.                                                                                             |
| `list_cycles`, `get_cycle_settings`                        | anyone     | Cycles with dates and progress, and the project's cycle settings.                                                                                   |
| `update_cycle_settings`, `update_cycle`                    | maintainer | Turn cycles on and set their length, start weekday, look-ahead, and cooldown; name a cycle.                                                         |
| `list_templates`                                           | anyone     | Issue templates and the fields each sets.                                                                                                           |
| `create_template`, `update_template`, `delete_template`    | maintainer | Manage templates by name; `archived` hides one, `position` reorders.                                                                                |
| `list_importable_templates`, `import_templates`            | maintainer | Find templates in connected GitHub and GitLab repositories and copy them in.                                                                        |
| `get_report`                                               | anyone     | A [report](guide/reports.md): `burndown`, `milestone`, `throughput`, `cycle-time`, `flow`, or `intake`, with a summary first and each chart's rows. |

### Views, bulk edit, and your inbox

| Tool                                        | Who    | Does                                                                                                                                  |
| ------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `list_views`, `apply_view`                  | anyone | Saved views with their filters, and the issues one shows.                                                                             |
| `create_view`, `update_view`, `delete_view` | anyone | Personal views; `shared: true` needs the member role.                                                                                 |
| `bulk_update_issues`                        | member | Sets fields on up to 1,000 issues named by `keys` or matched by `filter`. Skips issues you may not change. Try `dry_run: true` first. |
| `undo_bulk_update`                          | member | Reverts your bulk update within a minute, except fields someone changed since.                                                        |
| `list_notifications`                        | anyone | Your inbox, newest first. Reading marks nothing read.                                                                                 |
| `mark_notifications_read`                   | anyone | Marks `ids`, every entry on an issue (`key`), or `all` read.                                                                          |
| `archive_notifications`                     | anyone | Clears an issue's entries from your inbox until something new happens.                                                                |
| `list_my_issues`                            | anyone | Issues `assigned` to you, `reported`, `subscribed`, or `recent`, across projects.                                                     |
| `get_my_accounts`                           | anyone | Your linked GitHub and GitLab accounts, read-only.                                                                                    |

### Project settings, read-only

| Tool                | Who        | Does                                                                                                                      |
| ------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| `list_integrations` | maintainer | Each GitHub or GitLab repository's sync state, last error, last poll, and webhook health. Never tokens, keys, or secrets. |
| `list_intake_keys`  | maintainer | Intake keys with their public `tail_pk_` key, allowed origins, and whether revoked.                                       |

Tail serves tools only, no MCP resources or prompts. Each read a resource would offer, such as a project's statuses, is already a tool, and clients pick tools by their descriptions.

## Coverage

What a person can do in Tail, and where. "UI" means the web app only. Instance administration is out of scope for MCP.

| Capability                                                   | REST                               | MCP                                                                      |
| ------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------ |
| List and read projects                                       | `GET /projects`, `/projects/{key}` | `list_projects`, `get_project`                                           |
| Create or rename a project                                   | UI                                 | `create_project`, `update_project`                                       |
| List members                                                 | `GET /projects/{key}/members`      | `list_members`                                                           |
| Search, read, create, update issues                          | yes                                | `search_issues`, `get_issue`, `create_issue`, `update_issue`             |
| Delete an issue                                              | `DELETE /issues/{key}`             | `delete_issue`                                                           |
| Comments                                                     | list, add, edit, delete            | `get_issue`, `add_comment`, `edit_comment`, `delete_comment`             |
| Activity timeline                                            | UI                                 | `list_issue_activity`                                                    |
| Sub-issues and relations                                     | yes                                | `set_parent`, `add_relation`, `remove_relation`                          |
| Also open in another repository                              | `/issues/{key}/repositories`       | `get_issue`, `open_issue_in_repository`                                  |
| Attachments                                                  | list, upload                       | `list_attachments`, `add_attachment`                                     |
| Watch or mute an issue, watch a project                      | UI                                 | `watch_issue`, `watch_project`                                           |
| Labels and statuses                                          | list; manage in UI                 | `list_`, `create_`, `update_`, `delete_label` and `_status`              |
| Milestones, due dates, estimates                             | yes                                | `list_`, `create_`, `update_`, `delete_milestone`; issue fields          |
| Cycles and cycle settings                                    | yes                                | `list_cycles`, `update_cycle`, `get_` and `update_cycle_settings`        |
| Issue templates, and import from GitHub or GitLab            | read; manage in UI                 | `list_`, `create_`, `update_`, `delete_template`, `import_templates`     |
| Saved views                                                  | yes                                | `list_`, `apply_`, `create_`, `update_`, `delete_view`                   |
| Bulk edit and undo                                           | yes                                | `bulk_update_issues`, `undo_bulk_update`                                 |
| Inbox: list, mark read, archive                              | list, mark read                    | `list_notifications`, `mark_notifications_read`, `archive_notifications` |
| My issues                                                    | `GET /me/issues`                   | `list_my_issues`                                                         |
| Reports                                                      | `GET /projects/{key}/reports/...`  | `get_report`                                                             |
| Integration health, intake keys                              | UI                                 | `list_integrations`, `list_intake_keys` (read-only)                      |
| Bulk delete                                                  | UI                                 | Excluded: irreversible on many issues at once. Use `delete_issue`.       |
| Archive a project                                            | UI                                 | Excluded: hides the project from everyone and Tail has no unarchive.     |
| Add, remove, or invite members; change roles                 | UI                                 | Excluded: changes who can read the data, and invites send email.         |
| Connect, configure, or remove integrations and chat channels | UI                                 | Excluded: needs a browser sign-in with the provider and handles secrets. |
| Create or revoke intake keys                                 | UI                                 | Excluded: a key lets anyone file issues; keep a person in the loop.      |
| Email alert settings                                         | UI                                 | Excluded: account settings, like API tokens and passwords.               |
| API tokens                                                   | UI                                 | Excluded: a token must not mint tokens.                                  |
| See your linked accounts                                     | `GET /me/accounts`                 | `get_my_accounts`                                                        |
| Link GitHub and GitLab accounts                              | UI                                 | Excluded: proving an account needs a browser sign-in or a status code.   |

## Example: plan a release with an agent

A member asks their assistant to plan v1. The assistant works from the tool list alone:

1. `list_projects` finds `REL`, and `list_templates`, `list_milestones`, and `list_statuses` show what the project offers.
2. `create_issue` with `template: "Task"` makes the epic `REL-1`, then twice more with `parent: "REL-1"` for its sub-issues `REL-2` and `REL-3`.
3. `get_issue` reads `REL-1`'s `version`, and `update_issue` sets `milestone: "v1.0"`, `due_date: "2027-01-31"`, `estimate: 5`, and `cycle: "current"`.
4. `add_relation` records that `REL-2` `blocks` `REL-3`.
5. `bulk_update_issues` with `keys: ["REL-2", "REL-3"]`, `status: "In progress"`, and `cycle: "current"` starts both, and `get_report` with `report: "burndown"` confirms the cycle now holds them: "Cycle 1 has 8 days left: 0 of 3 issues (0%) completed; 3 remain."
6. `add_comment` asks `@AdaLovelace` for a review, which lands in her inbox (`list_notifications` with her token).
7. `create_view` saves `filter: { status: ["In progress"], cycle: "current" }` as "In flight", and `apply_view` with `view: "In flight"` lists the work.
8. A duplicate turns up: `add_relation` with `side: "duplicate_of"` closes it as canceled.
9. `list_my_issues` with `view: "reported"` shows everything the assistant filed.

## Client setup

Create a personal API token in Tail first, under your name, then **API tokens**. That page also shows this instance's MCP address, and after you create a token it shows a config snippet with the address and token filled in. Replace `https://tail.example.com` with your Tail's address and `tail_pat_...` with the token. Prefer a read-only token for an assistant that only needs to look things up.

### Claude Code

```sh
claude mcp add --transport http tail https://tail.example.com/mcp \
  --header "Authorization: Bearer tail_pat_..."
```

Add `--scope user` to use it in every project, or `--scope project` to share the server (without the token) through `.mcp.json`.

### Claude Desktop

Claude Desktop's config file starts local servers, so bridge to Tail with [`mcp-remote`](https://www.npmjs.com/package/mcp-remote). In `claude_desktop_config.json` (Settings, Developer, Edit Config):

```json
{
  "mcpServers": {
    "tail": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://tail.example.com/mcp",
        "--header",
        "Authorization:${TAIL_AUTH}"
      ],
      "env": { "TAIL_AUTH": "Bearer tail_pat_..." }
    }
  }
}
```

The header value goes through `env` because some platforms split arguments on spaces. Restart Claude Desktop after saving.

### Cursor

In `~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project:

```json
{
  "mcpServers": {
    "tail": {
      "url": "https://tail.example.com/mcp",
      "headers": { "Authorization": "Bearer tail_pat_..." }
    }
  }
}
```

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.tail]
url = "https://tail.example.com/mcp"
bearer_token_env_var = "TAIL_TOKEN"
```

Then export the token where you start Codex: `export TAIL_TOKEN=tail_pat_...`.

## Trying it by hand

The MCP Inspector's CLI calls a tool directly:

```sh
bunx @modelcontextprotocol/inspector --cli https://tail.example.com/mcp --transport http \
  --header "Authorization: Bearer tail_pat_..." \
  --method tools/call --tool-name search_issues --tool-arg project=TAIL
```

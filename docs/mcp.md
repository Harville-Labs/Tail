# MCP server

Tail serves the [Model Context Protocol](https://modelcontextprotocol.io) at `/mcp`, so an AI assistant can find, file, and update issues for you. It uses the streamable HTTP transport in stateless mode: every request is a `POST` of JSON-RPC, and Tail keeps no MCP session between requests. `GET` and `DELETE` answer `405`.

## Authentication

Send a personal API token, the same kind the REST API uses:

```
Authorization: Bearer tail_pat_...
```

A request without a token, or with an unknown, expired, or revoked one, gets `401` with a `WWW-Authenticate: Bearer` header. Tail doesn't offer OAuth for MCP; configure the header in your client as shown below.

The tools act as you. You see the projects you belong to, and your project role decides what you can do ([roles](guide/projects.md#roles)). A viewer can read but gets an error from `create_issue`, `update_issue`, and `add_comment`. A read-only token lists only the read tools.

## Tools

| Tool                 | Reads or writes | Input                                                                                                                                                                                                |
| -------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_projects`      | reads           | none                                                                                                                                                                                                 |
| `search_issues`      | reads           | `project`; optional `text`, `status` (list), `assignee`, `labels` (all must match), `milestone`, `cycle`, `due`, `hasParent`, `epic`, `blocked`, `limit`, `cursor`                                   |
| `get_issue`          | reads           | `key`, like `TAIL-12`. Returns the description, comments, parent, sub-issues and progress, relations, linked GitHub or GitLab issues, linked pull or merge requests with their state, and `version`. |
| `list_labels`        | reads           | `project`                                                                                                                                                                                            |
| `list_statuses`      | reads           | `project`. Each status's name, category, and color, in board order.                                                                                                                                  |
| `list_milestones`    | reads           | `project`; optional `state` (`open` or `closed`). Each milestone's due date and how many of its issues and points are closed.                                                                        |
| `list_cycles`        | reads           | `project`; optional `state` (`past`, `current`, or `upcoming`). Each cycle's dates, days left, issues and points closed, and what an ended one carried over.                                         |
| `list_templates`     | reads           | `project`. Each issue template's name, description, title prefix, Markdown body, and the type, priority, labels, and status it sets.                                                                 |
| `create_issue`       | writes          | `project`, `title`; optional `body`, `type`, `status`, `priority`, `labels`, `assignee`, `milestone`, `due_date`, `estimate`, `cycle`, `repositories`, `template`                                    |
| `update_issue`       | writes          | `key`, `version`; optional `title`, `body`, `status`, `priority`, `labels` (replaces the set), `assignee`, `milestone`, `due_date`, `estimate`, `cycle`                                              |
| `list_attachments`   | reads           | `key`. Each file's name, kind, size, and URL.                                                                                                                                                        |
| `add_attachment`     | writes          | `project`, `filename`, `contentBase64` (at most `ATTACHMENT_MAX_BYTES` decoded). Returns Markdown to put in a body or comment, which attaches the file.                                              |
| `add_comment`        | writes          | `key`, `body`                                                                                                                                                                                        |
| `set_parent`         | writes          | `key`, `parent` (a key in the same project, or `null`). Loops are refused.                                                                                                                           |
| `add_relation`       | writes          | `key`, `side` (`blocks`, `blocked_by`, `duplicate_of`, or `duplicated_by`), `other`. `duplicate_of` closes the issue as canceled.                                                                    |
| `remove_relation`    | writes          | `key`, `side`, `other`. Removing `duplicate_of` reopens the issue in the status it had.                                                                                                              |
| `list_views`         | reads           | optional `project` (omit for your My issues views), `page` (`list` or `board`). Each view's name, whether it is shared, its id, and its filters.                                                     |
| `apply_view`         | reads           | `view` (an id from `list_views`), optional `limit`, `cursor`. The issues the view shows, as the page lists them.                                                                                     |
| `bulk_update_issues` | writes          | `project`, and `keys` or `query`; any of `status`, `priority`, `type`, `assignee`, `add_labels`, `remove_labels`, `milestone`, `cycle`, `due_date`, `estimate`, `parent`; optional `dry_run`         |
| `list_notifications` | reads           | optional `unread`, `limit` (default 20), `cursor`. Your inbox, newest first. Reading it marks nothing read.                                                                                          |
| `my_issues`          | reads           | optional `view` (`assigned`, `reported`, `subscribed`, or `recent`), `state`, `priority`, `type`, `text`, `limit` (default 20), `cursor`                                                             |
| `get_report`         | reads           | `project`, `report` (`burndown`, `milestone`, `throughput`, `cycle-time`, `flow`, or `intake`); optional `from`, `to`, `label`, `type`, `assignee`, `cycle`, `milestone`, `unit`                     |

`project` is a project key like `TAIL`. `assignee` is `me`, `none`, or the email of a project member. `labels` are label names that already exist in the project. `status` is a status name from `list_statuses`, such as `In progress`, matched ignoring case. Each project has its own statuses, so call `list_statuses` before you filter or set one. An unknown name is an error that lists the project's statuses. `template` is a template name from `list_templates`, matched ignoring case. It fills the body, type, priority, labels, and status you leave out; the title is used as given, so add the template's title prefix yourself. `repositories` names the connected repositories to open the issue in, like `["acme/app"]`; `[]` keeps it in Tail, and leaving it out uses the repositories selected by default.

`milestone` is a milestone title from `list_milestones`; in `search_issues`, `none` finds issues without one. `due_date` is a date like `2026-12-01`, and `estimate` is whole points from 0 to 1000. In `create_issue` and `update_issue`, `null` removes any of the three. `due` in `search_issues` is `overdue` (open and past its date), `soon` (open and due within three days), `set`, or `none`, counted from today in UTC.

`cycle` is `current` (the cycle whose dates contain today in UTC), a cycle number from `list_cycles`, or a cycle id; in `search_issues`, `none` finds issues in no cycle, and in `create_issue` and `update_issue`, `null` takes the issue out of its cycle. Only the current cycle and upcoming ones take issues, and the project must have [cycles](guide/cycles.md) turned on. Putting an issue in a cycle needs the member role or higher.

`bulk_update_issues` changes the same fields on many issues of one project: the issues named by `keys`, or every issue a filter `query` like `priority=high&label=bug` matches, at most 1,000. Issues you may not change are skipped and listed with the reason. With `dry_run` it changes nothing and reports what would change. The result has a bulk action id; undo it within a minute through the [REST API](api.md#bulk-edit).

`get_report` returns a [report](guide/reports.md)'s numbers with a one-paragraph summary first, so an assistant can answer "how did the last cycle go?" with `report: "burndown"` and `cycle` set to that cycle's number from `list_cycles`: "Cycle 12 finished 14 of 18 issues (78%); 4 carried over; median cycle time 2.5 days." The text then lists each chart's rows; `structuredContent` has the full report as the [REST API](api.md#reports) returns it, with the unit of every series. `assignee` takes `me`, `none`, or a member's email.

`update_issue` needs the `version` that `get_issue` returned. If someone changed the issue since, nothing is updated and the error names the current version, so the assistant can read the issue again and retry without overwriting the other edit.

Each result has a short text summary and the same data as `structuredContent`. Read tools are marked `readOnlyHint`; `update_issue` is marked `destructiveHint` because it overwrites fields.

## Client setup

Create a personal API token in Tail first. Replace `https://tail.example.com` with your Tail's address and `tail_pat_...` with the token. Prefer a read-only token for an assistant that only needs to look things up.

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

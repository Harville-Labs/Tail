# REST API

Tail serves a JSON API under `/api/v1`. The machine-readable description is the OpenAPI 3.1 document at `GET /api/v1/openapi.json`, generated from the same Zod schemas the handlers use. This page covers what the document can't: authentication, errors, paging, and the public intake endpoint.

## Authentication

Every endpoint except `/api/v1/intake` and `/api/v1/openapi.json` takes a personal API token:

```sh
curl -H "Authorization: Bearer tail_pat_..." https://tail.example.com/api/v1/projects
```

Create tokens on **API tokens** in your settings (your name, then **API tokens**), from a signed-in browser session; a token cannot create other tokens. Each token has a name, read-only or read and write access, and an expiry of 30 days, 90 days, 1 year, or never. Tail shows the token once, with a curl example and an MCP client config to copy. A token acts as its user, with that user's project roles. A read-only token (scope `read`) may only read issues and comments, whatever the role. A missing, unknown, expired, or revoked token answers `401` with a `WWW-Authenticate: Bearer` header.

## Endpoints

| Method and path                                        | Does                                                                                                                  |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/projects`                                 | Projects you can see. `?includeArchived=true` adds archived ones.                                                     |
| `GET /api/v1/projects/{key}`                           | One project, by key such as `TAIL`.                                                                                   |
| `GET /api/v1/projects/{key}/issues`                    | Issues, newest first, filtered and paged (below).                                                                     |
| `POST /api/v1/projects/{key}/issues`                   | Create an issue.                                                                                                      |
| `GET /api/v1/projects/{key}/labels`                    | The project's labels.                                                                                                 |
| `GET /api/v1/projects/{key}/milestones`                | The project's milestones with their progress (below).                                                                 |
| `POST /api/v1/projects/{key}/milestones`               | Create a milestone. Maintainers and owners.                                                                           |
| `GET /api/v1/projects/{key}/statuses`                  | The project's statuses, in board order (below).                                                                       |
| `GET /api/v1/projects/{key}/cycles`                    | The project's cycles with their progress and, once ended, their stats (below).                                        |
| `GET /api/v1/projects/{key}/cycle-settings`            | Whether the project runs cycles, and how (below).                                                                     |
| `PATCH /api/v1/projects/{key}/cycle-settings`          | Turn cycles on or off, or change them. Maintainers and owners.                                                        |
| `GET /api/v1/projects/{key}/reports/{report}`          | A report's series, with units and a plain summary (below).                                                            |
| `GET /api/v1/projects/{key}/templates`                 | The project's issue templates, in order (below). `?archived=true` adds archived ones.                                 |
| `GET /api/v1/projects/{key}/members`                   | Members and their roles.                                                                                              |
| `GET /api/v1/projects/{key}/member-candidates?q=`      | People with an account who aren't members, best match first (below). Owners, with a `write` token.                    |
| `POST /api/v1/projects/{key}/issues/bulk`              | Change the same fields on many issues (below).                                                                        |
| `POST /api/v1/bulk-actions/{id}/undo`                  | Undo a bulk edit you made in the last minute (below).                                                                 |
| `GET /api/v1/projects/{key}/views`                     | Saved views you see on the list, or `?page=board` (below).                                                            |
| `POST /api/v1/projects/{key}/views`                    | Save a view (below).                                                                                                  |
| `GET /api/v1/me/views`                                 | Your My issues views.                                                                                                 |
| `POST /api/v1/me/views`                                | Save a My issues view: `{ "name": "Urgent", "query": "priority=urgent" }`.                                            |
| `GET /api/v1/views/{id}`                               | One saved view.                                                                                                       |
| `PATCH /api/v1/views/{id}`                             | Rename a view, replace its `query`, or set `shared`.                                                                  |
| `DELETE /api/v1/views/{id}`                            | Delete a saved view.                                                                                                  |
| `GET /api/v1/issues/{key}`                             | One issue, by key such as `TAIL-12`, with its `links` (below).                                                        |
| `PATCH /api/v1/issues/{key}`                           | Update an issue. Send the `version` you read.                                                                         |
| `DELETE /api/v1/issues/{key}`                          | Delete an issue and its synced copies (below). Owners only.                                                           |
| `GET /api/v1/milestones/{id}`                          | One milestone, by id.                                                                                                 |
| `GET /api/v1/templates/{id}`                           | One issue template, by id.                                                                                            |
| `PATCH /api/v1/milestones/{id}`                        | Update, close, or reopen a milestone. Maintainers and owners.                                                         |
| `DELETE /api/v1/milestones/{id}`                       | Delete a milestone; its issues lose it. Maintainers and owners.                                                       |
| `GET /api/v1/cycles/{id}`                              | One cycle, by id.                                                                                                     |
| `PATCH /api/v1/cycles/{id}`                            | Name a cycle: `{ "name": "Launch prep" }`. Maintainers and owners.                                                    |
| `GET /api/v1/issues/{key}/comments`                    | Comments, oldest first.                                                                                               |
| `POST /api/v1/issues/{key}/comments`                   | Add a comment.                                                                                                        |
| `PATCH /api/v1/comments/{id}`                          | Edit your comment: `{ "body": "..." }`.                                                                               |
| `DELETE /api/v1/comments/{id}`                         | Delete your comment, or anyone's as a maintainer or owner.                                                            |
| `GET /api/v1/issues/{key}/repositories`                | The project's connected repositories and whether the issue is in each (below).                                        |
| `POST /api/v1/issues/{key}/repositories`               | Open the issue in another connected repository: `{ "repository": "acme/app" }`.                                       |
| `PUT /api/v1/issues/{key}/parent`                      | Set the parent: `{ "parent": "TAIL-3" }`, or `null` for none (below).                                                 |
| `POST /api/v1/issues/{key}/relations`                  | Relate the issue to another: `{ "side": "blocked_by", "issue": "OPS-4" }` (below).                                    |
| `DELETE /api/v1/issues/{key}/relations/{side}/{other}` | Remove a relation, like `DELETE /api/v1/issues/TAIL-12/relations/blocked_by/OPS-4`.                                   |
| `POST /api/v1/projects/{key}/attachments?filename=`    | Upload a file as the raw body. Returns its `markdown`; the file is attached once a saved body or comment links to it. |
| `GET /api/v1/issues/{key}/attachments`                 | Files attached to the issue and its comments.                                                                         |
| `GET /api/v1/notifications`                            | Your inbox, newest first (below).                                                                                     |
| `POST /api/v1/notifications/read`                      | Mark inbox entries read (below).                                                                                      |
| `GET /api/v1/me/issues`                                | Issues that concern you across your projects (below).                                                                 |
| `GET /api/v1/me/accounts`                              | Your linked GitHub and GitLab accounts, read-only. Link them in the web app.                                          |
| `POST /api/v1/intake`                                  | Public feedback intake (below).                                                                                       |
| `GET /api/v1/openapi.json`                             | The OpenAPI document.                                                                                                 |

Request bodies are `application/json`, at most 256 KiB, except uploads, which are the raw file up to `ATTACHMENT_MAX_BYTES` (default 25 MiB). The type is decided from the bytes; see [self-hosting/storage.md](self-hosting/storage.md#what-can-be-uploaded). Fetch an attachment's `url` with the same token.

```sh
curl -H "Authorization: Bearer tail_pat_..." --data-binary @screenshot.png \
  "https://tail.example.com/api/v1/projects/TAIL/attachments?filename=screenshot.png"
```

Keys are case-insensitive. Setting `status`, `priority`, `assigneeId`, `labelIds`, `milestone`, `dueDate`, or `estimate` on create needs the triage permission, and `cycle` needs the edit permission, as in the web UI.

### Statuses

Each project has its own statuses, and each status belongs to a fixed category: `triage`, `backlog`, `unstarted`, `started`, `review`, `completed`, or `canceled`. Statuses in `completed` and `canceled` are closed. [Working with issues](guide/issues.md#statuses) explains the categories.

`GET /api/v1/projects/{key}/statuses` answers `{ "statuses": [...] }`, each with `id`, `name`, `category`, `color`, and `position` (its order within the category, from 0). The list is in board order: by category, then by position.

An issue's `status` is an object: `{ "id": "...", "name": "In progress", "category": "started", "color": "#6e56cf" }`. When you create or update an issue, send `status` as a status id or a status name. Names match ignoring case. A status the project doesn't have answers `422`, and the message lists the project's statuses. A new issue without `status` starts in the project's first `triage` status.

### Templates

`GET /api/v1/projects/{key}/templates` answers `{ "templates": [...] }`, each with `id`, `name`, `description`, `titlePrefix`, `body`, `type`, `priority`, `labelIds`, `statusId`, `position`, and `archived`. A null `type`, `priority`, or `statusId` leaves the project default. Templates are managed in the web app; see [Issue templates](guide/templates.md).

To open an issue from a template, send its id as `templateId` when you create the issue. The template fills `body`, `type`, `priority`, `labelIds`, and `status` where you leave them out; a field you send wins, and `labelIds: []` means no labels. The `title` is used as you send it, so put the template's `titlePrefix` in front yourself. The template's own settings don't need the triage permission, but the fields you send still do. An archived template, or one from another project, answers `422`.

```sh
curl -H "Authorization: Bearer tail_pat_..." -H "content-type: application/json" \
  -d '{"title": "[Bug] Checkout crashes on Safari", "templateId": "0193..."}' \
  https://tail.example.com/api/v1/projects/TAIL/issues
```

### Listing issues

`GET /api/v1/projects/{key}/issues` takes these query parameters, all optional:

| Parameter   | Meaning                                                                               |
| ----------- | ------------------------------------------------------------------------------------- |
| `status`    | Comma-separated status ids or names, such as `Todo,In progress`. May repeat.          |
| `category`  | Comma-separated status categories, such as `triage,backlog`. May repeat.              |
| `state`     | `open` or `closed`.                                                                   |
| `priority`  | Comma-separated priorities.                                                           |
| `type`      | Comma-separated types.                                                                |
| `assignee`  | A user id, or `none` for unassigned issues.                                           |
| `label`     | A label name.                                                                         |
| `q`         | Text to find in the title or body.                                                    |
| `milestone` | A milestone title or id, or `none` for issues without one.                            |
| `cycle`     | `current`, a cycle number, a cycle id, or `none` for issues in no cycle.              |
| `due`       | `overdue`, `soon` (open, due within three days), `set`, or `none`.                    |
| `today`     | Your date for `due` and `cycle=current`, like `2026-11-29`. Defaults to today in UTC. |
| `sort`      | `number` (newest first, the default) or `due` (soonest first).                        |
| `hasParent` | `true` for sub-issues only, `false` for top-level issues only.                        |
| `epic`      | `true` for issues with sub-issues, `false` for the rest.                              |
| `blocked`   | `true` for issues an open issue blocks, `false` for the rest.                         |
| `limit`     | 1 to 200, default 50.                                                                 |
| `cursor`    | The `nextCursor` from the previous page.                                              |

The answer is `{ "issues": [...], "nextCursor": 12 }`. `nextCursor` is `null` on the last page. With `sort=due` it counts issues already returned rather than naming an issue number, so issues filed while you page can shift a page by one.

### Milestones, due dates, and estimates

A milestone groups issues toward a release or a date. `GET /api/v1/projects/{key}/milestones` answers `{ "milestones": [...] }`, open ones first, then by due date and title. `?state=open` or `?state=closed` lists one kind. Each has `id`, `projectId`, `title`, `description`, `dueDate` (a date like `2026-12-01`, or `null`), `state` (`open` or `closed`), `createdAt`, `updatedAt`, and `progress`: `{ "total": 5, "closed": 2, "points": { "total": 13, "closed": 5 } }`. `points` is `null` when no issue in the milestone has an estimate.

Create a milestone with `POST /api/v1/projects/{key}/milestones` and `{ "title": "v1.0", "dueDate": "2026-12-01" }`; `description` and `state` are optional. The answer is `201` with the milestone and a `Location` of `/api/v1/milestones/{id}`. Change one with `PATCH /api/v1/milestones/{id}`, sending only the fields to change; `{ "state": "closed" }` closes it. A title the project already uses answers `409`. Deleting a milestone leaves its issues without one. Creating, changing, and deleting milestones needs the maintainer or owner role.

An issue has `milestone` (`{ "id", "title", "state", "dueDate" }` or `null`), `dueDate` (a date or `null`), and `estimate` (whole points from 0 to 1000, or `null`). When you create or update an issue, send `milestone` as a milestone title or id, and `null` to remove any of the three. An unknown milestone answers `422` and the message lists the project's milestones.

### Cycles

A project runs [cycles](guide/cycles.md) once a maintainer turns them on. `GET /api/v1/projects/{key}/cycle-settings` answers `{ "enabled": true, "lengthWeeks": 2, "startWeekday": 1, "upcoming": 2, "cooldownDays": 0 }`. `startWeekday` is 1 (Monday) to 7 (Sunday). `PATCH` the same path with only the fields to change; turning cycles on creates the current and upcoming cycles in the same request.

`GET /api/v1/projects/{key}/cycles` answers `{ "cycles": [...] }`, oldest first. `?state=current`, `?state=upcoming`, or `?state=past` lists one kind. Each has `id`, `projectId`, `number`, `name` (empty when unnamed), `startDate` and `endDate` (inclusive UTC dates), `state`, `daysLeft` (counting today; 0 once ended), `progress`, `stats`, and `closedAt`. `progress` is like a milestone's, plus `byCategory`: `{ "started": { "issues": 2, "points": 5 } }` for each status category that has issues. The current cycle is the one whose dates contain today's UTC date.

`days` lists the cycle's scope and completed counts for each day the daily job ran in it, oldest first: `{ "date": "2026-12-08", "scope": { "issues": 9, "points": 21 }, "completed": { "issues": 2, "points": 5 } }`. The end day holds the counts at the moment the cycle ended. `stats` is `null` until the cycle ends. Then it holds `scopeAtStart`, `added`, `completed`, and `carriedOver`, each `{ "issues": 3, "points": 8 }`, with `points` `null` when no issue has an estimate. When a cycle ends, its open issues move to the next cycle.

An issue has `cycle` (`{ "id", "number", "name", "startDate", "endDate" }` or `null`). When you create or update an issue, send `cycle` as `"current"`, a cycle number, or a cycle id, and `null` to take the issue out. Only the current cycle and upcoming ones take issues; any other cycle, or a project with cycles off, answers `422` with a message that lists the open cycles. Cycles are not synced to GitHub or GitLab.

### Reports

`GET /api/v1/projects/{key}/reports/{report}` returns the numbers behind a [report](guide/reports.md). `{report}` is `burndown`, `milestone`, `throughput`, `cycle-time`, `flow`, or `intake`; any other name is `404`. Reading a report needs only read access, so a read-only token can.

The query takes the same fields as the Reports page. Each report reads the ones that apply to it:

| Field                       | Reports                              | Means                                                                                                                       |
| --------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `from`, `to`                | throughput, cycle-time, flow, intake | UTC dates like `2026-11-02`. `to` defaults to today and `from` to the Monday 11 weeks before `to`'s week. At most 366 days. |
| `label`, `type`, `assignee` | all but burndown                     | A label name, an issue type, and a user id or `none`. They match each issue as it is now.                                   |
| `cycle`                     | burndown                             | `current`, a cycle number, or a cycle id. Defaults to the running cycle, or the latest that started.                        |
| `milestone`                 | milestone                            | A milestone id or title. Defaults to the open milestone due soonest.                                                        |
| `unit`                      | burndown, milestone                  | `issues` (the default) or `points`, the sum of estimates.                                                                   |

Burndown comes from the cycle's daily counts, so it refuses `label`, `type`, and `assignee` with `422`. A project with cycles off, or with no milestones, answers `422` with a message that says so.

Every report has `report`, `project`, `title`, `filters` (the ones applied), `summary` (one plain paragraph), and `units`, which names the unit of each numeric series field: `{ "remaining": "issues", "ideal": "issues" }`, or `days` for durations. Then:

- `burndown`: `cycle` (`number`, `name`, `startDate`, `endDate`, `state`, `daysLeft`), `stats` (as on the cycle), `medianCycleTimeDays`, `pointsAvailable`, and `days`: `{ "date", "scope", "completed", "remaining", "ideal" }` for every day of the cycle, `null` on days the daily job didn't record.
- `milestone`: `milestone` (`id`, `title`, `dueDate`, `state`, `createdOn`), `pointsAvailable`, and `days`: `{ "date", "scope", "done" }`, where `done` counts closed issues. Days after today are `null`.
- `throughput`: `range` and `weeks`: `{ "week", "total", "bug", "feature", "task", "feedback" }`, where `week` is the Monday that starts it.
- `cycle-time`: `range`, `lead`, and `cycle`, each `{ "count", "median", "p85", "histogram", "weeks" }` in days. `histogram` lists `{ "bucket", "min", "max", "count" }`; `weeks` lists `{ "week", "count", "median", "p85" }`.
- `flow`: `range` and `days`: `{ "date", "triage", "backlog", "unstarted", "started", "review", "completed", "canceled" }`, issues per status category at the end of the day.
- `intake`: `range`, `waitingNow`, `medianWaitDays`, and `weeks`: `{ "week", "received", "triaged", "medianWaitDays" }`.

```sh
curl -H "Authorization: Bearer tail_pat_..." \
  "https://tail.example.com/api/v1/projects/TAIL/reports/burndown?cycle=12"
```

```json
{
  "report": "burndown",
  "summary": "Cycle 12 finished 14 of 18 issues (78%); 4 carried over; median cycle time 2.5 days.",
  "units": { "scope": "issues", "completed": "issues", "remaining": "issues", "ideal": "issues" },
  "days": [{ "date": "2026-11-02", "scope": 16, "completed": 0, "remaining": 16, "ideal": 16 }]
}
```

### Linked issues and pull requests

`GET /api/v1/issues/{key}` adds `links`: the GitHub or GitLab issue it syncs with (`kind: "issue"`), and each linked pull request (`kind: "pull_request"`) or merge request (`kind: "merge_request"`) with its `title`, `state` (`open`, `draft`, `merged`, or `closed`), and `closesIssue`. An issue link's `externalAssignees` lists the logins assigned on the provider other than the Tail `assignee`, such as people with no linked account; they are read-only and empty on other links. See [integrations/github.md](integrations/github.md#pull-request-links).

### Parents and relations

Every issue has `parent` (`{ id, key, title }` or `null`), `subIssues` (`{ closed, total }`, its direct sub-issues), and `blocked` (whether an open issue blocks it). `GET /api/v1/issues/{key}` adds `children`, its sub-issues with their `status` and `estimate`, and `related`: the issues it `blocks`, is `blocked_by`, is a `duplicate_of`, and is `duplicated_by`. Related issues in projects you can't read are left out and counted in `hiddenRelated`.

`PUT /api/v1/issues/{key}/parent` takes `{ "parent": "TAIL-3" }` or `{ "parent": null }` and answers the issue. The parent must be in the same project, and one that is already below the issue answers `422`.

`POST /api/v1/issues/{key}/relations` takes `side` (`blocks`, `blocked_by`, `duplicate_of`, or `duplicated_by`, read from this issue) and the other issue's key, and answers `{ "related": {...}, "hiddenRelated": 0 }`. The other issue may be in any project you can read. Marking an issue a duplicate closes it in its project's first `canceled` status. `DELETE /api/v1/issues/{key}/relations/{side}/{other}` removes a relation; removing a duplicate reopens it in the status it had, unless someone moved it since. An issue can be a duplicate of one issue only.

These need a token with the `write` scope and a role that may edit issues in the issue's project, and in the duplicate's project when marking one. See [Sub-issues, epics, and relations](guide/issues.md#sub-issues-epics-and-relations).

### Repositories

When the project is connected to GitHub or GitLab, `POST /api/v1/projects/{key}/issues` takes `repositories`: the repositories to open the issue in, as paths like `acme/app` or integration ids. `[]` keeps the issue in Tail only. Without it, the issue goes into the repositories selected by default in the integration settings. A path the project doesn't connect, or one that two connected repositories share, answers `422`.

`GET /api/v1/issues/{key}/repositories` lists each connected repository with its `state`: `linked` (with its `externalUrl`), `pending` while sync creates the copy, or `available`. `POST` to the same path with `{ "repository": "acme/app" }` opens the issue there too and answers the same list. It needs the member role or higher, and adding a repository the issue is already in changes nothing. See [integrations/github.md](integrations/github.md#several-repositories-in-one-project).

### Inbox

Deleting an issue deletes its copies on GitHub and GitLab too. Where the provider refuses, Tail closes the copy instead (as not planned on GitHub) and leaves a comment saying why. Expect GitHub to refuse: it documents no GitHub App permission for deleting issues. A copy in a repository whose sync is paused or stopped is handled within 15 minutes of sync resuming. See [Deletions and transfers](integrations/recovery.md#deletions-and-transfers). Editing or deleting a synced comment changes or deletes its copies the same way, and edits and deletions made on GitHub or GitLab reach Tail.

`GET /api/v1/notifications` lists the token owner's inbox entries, newest first: `{ "notifications": [...], "nextCursor": "..." }`. Each has its `id`, `reason` (`mentioned`, `assigned`, `reported`, `commented`, or `watching`), `readAt`, `createdAt`, `actor` (a display name), `summary` (such as `assigned it to you`), and the `issue` it is about. `?unread=true` lists only unread entries; `limit` (1 to 200, default 50) and `cursor` page as for issues. Archived entries and entries from projects you have left aren't listed. See [guide/inbox.md](guide/inbox.md) for who gets an entry.

`POST /api/v1/notifications/read` takes exactly one of `{ "ids": [...] }`, `{ "issueId": "..." }`, or `{ "all": true }` and answers `{ "updated": 2 }`, the number of unread entries it marked read. It needs a token with the `write` scope.

### My issues

`GET /api/v1/me/issues` lists issues across every project you are a member of, most recently updated first. `view` is `assigned` (the default), `reported`, `subscribed` (watched or mentioned), or `recent` (any of those, plus issues you commented on). It takes `state`, `priority`, `type`, `label`, `q`, and `limit` as in [Listing issues](#listing-issues). `nextCursor` is a string here; pass it back as `cursor`.

### Bulk edit

`POST /api/v1/projects/{key}/issues/bulk` takes either `ids` (issue ids) or `query` (a filter query string, as in the list page URL), and `changes`:

```json
{
  "query": "state=open&label=bug",
  "changes": { "status": "Done", "addLabels": ["triaged"], "assigneeId": null },
  "dryRun": false
}
```

`changes` takes `status` (an id or name), `priority`, `type`, `assigneeId`, `addLabels` and `removeLabels` (ids or names), `milestone` (an id or title, or `null`), `dueDate`, `estimate`, and `parentId`. A `query` matching more than 1,000 issues is refused with `422`. The changes apply in one transaction, each issue with the same permission checks as `PATCH`, and without a `version`: a bulk edit overwrites only the fields it names. The answer lists each issue's `outcome` (`changed`, `unchanged`, or `skipped` with a `reason`) and the `diff` of what changed, plus a `message` and a `bulkActionId`. With `"dryRun": true` nothing changes and the answer says what would.

`POST /api/v1/bulk-actions/{id}/undo` reverts that bulk edit: the fields it changed, on the issues it changed, except fields someone changed since. Only its author may undo it, once, within 60 seconds; after that the answer is `409`.

### Saved views

A saved view has a `name`, a `page` (`list`, `board`, or `my-issues`), the page's filter `query` string, and `shared`. Sharing a view, and changing or deleting a shared one, needs the `view.manage_shared` permission (owners, maintainers, members). A `query` value the filters would ignore, like `priority=huge`, is refused with `422`; parameters Tail doesn't know are kept. See [Saved views](guide/views.md).

### Member candidates

`GET /api/v1/projects/{key}/member-candidates?q=ada%20lv` searches the people who have a Tail account and aren't members of the project, for adding one. It needs a role that may manage members (owners, and instance admins) and a token with the `write` scope, because it lists the instance's users.

`q` is at most 100 characters. Each word must match the name or the email, ignoring case: as the start of the text, the start of a word, anywhere, or as letters in order with gaps, scored in that order. Without `q`, the answer is the most recently active people. Either way it holds at most 20 `candidates`, each with `id`, `name`, `email`, `image`, and `invited` (an invite to this project is pending for their email). Add one with their email through the web app. Searches are limited to 60 a minute per user (bursts up to 60); over the limit the answer is `429` with `Retry-After`.

### Concurrent edits

Every issue has a `version`. `PATCH` needs the `version` you last read. If someone changed the issue since, the answer is `409` and nothing changes: read it again and reapply your change.

## Errors

Every error has the same shape:

```json
{
  "error": {
    "code": "invalid",
    "message": "title: Too small: expected string to have >=1 characters",
    "issues": [{ "path": "title", "message": "..." }]
  }
}
```

| Status | `code`                   | When                                                                      |
| ------ | ------------------------ | ------------------------------------------------------------------------- |
| 400    | `bad_request`            | The body is not valid JSON.                                               |
| 401    | `unauthorized`           | The token or intake key is missing or not valid.                          |
| 403    | `forbidden`              | Your role, the token's scope, or the intake key's origins don't allow it. |
| 404    | `not_found`              | No such project or issue, or you have no access to the project.           |
| 409    | `conflict`               | A stale `version`, a duplicate, or an archived project.                   |
| 413    | `payload_too_large`      | The body is over the limit.                                               |
| 415    | `unsupported_media_type` | The body is not `application/json`.                                       |
| 422    | `invalid`                | The input fails validation; `issues` lists the fields.                    |
| 429    | `rate_limited`           | Too many intake posts or member searches; wait `Retry-After` seconds.     |
| 500    | `internal`               | A bug in Tail. The server log has the cause.                              |

## Intake

`POST /api/v1/intake` is the endpoint a website's feedback form posts to. It needs no token. Instead it takes a public intake key (`tail_pk_...`), created per project by an owner or maintainer, either in the `X-Tail-Intake-Key` header or as a `key` field in the body. The key is not a secret: it only lets someone file feedback into its project.

```sh
curl -X POST https://tail.example.com/api/v1/intake \
  -H "Content-Type: application/json" \
  -H "X-Tail-Intake-Key: tail_pk_..." \
  -d '{"title":"Checkout is broken","body":"The pay button does nothing.","email":"ada@example.com","meta":{"page":"/cart"}}'
```

| Field   | Required | Meaning                                                                                                                                                                                                                                                                               |
| ------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title` | yes      | 1 to 256 characters.                                                                                                                                                                                                                                                                  |
| `body`  | yes      | The reporter's text.                                                                                                                                                                                                                                                                  |
| `email` | no       | Where to reach the reporter. Shown only to people who may triage, never logged.                                                                                                                                                                                                       |
| `meta`  | no       | Up to 20 fields of strings (500 characters at most), numbers, or booleans, such as the page URL or app version. Shown as a table under the body, and the first four, in the order sent, as fields of Slack and Discord notifications and alert emails. Leave personal data out of it. |

A submission becomes an issue of type `feedback` in the project's first `triage` status, with the key's default labels. The answer is `201 {"received": true}`; it does not reveal the issue key.

**Limits.** The body is capped at 16 KiB, checked before it is parsed. Each client address may submit 10 times a minute (bursts up to 10), and each key 60 times a minute (bursts up to 60). Over the limit, the answer is `429` with `Retry-After`.

**Browsers and CORS.** A browser sends a preflight before the JSON post. Tail answers it only for an origin that some active intake key lists in its allowed origins. The post itself is accepted only when its `Origin` is one of that key's allowed origins, and only then carries `Access-Control-Allow-Origin`. A request without an `Origin` header (from a server, not a browser) is accepted. [examples/feedback-form](https://github.com/Harville-Labs/Tail/tree/main/examples/feedback-form) is a working form.

**Client addresses behind a proxy.** By default the rate limit uses the address of the connection. Behind a reverse proxy, set `TAIL_TRUSTED_PROXY_HEADER` to the header your proxy writes the client address into (such as `x-forwarded-for`), or every submission looks like it comes from the proxy. Tail takes the last entry of that header, the one your proxy appended. Set it only when a proxy you run always sets that header; otherwise clients can choose their own address. Sign-in rate limits follow the same rule. Tail ignores every other forwarded header, including `x-forwarded-for` when you trust a different one.

**More than one replica.** Rate limits are counted in Postgres, so every web replica shares one budget per key and per address.

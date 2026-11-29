# 0008. Projects define their statuses, and code branches on fixed categories

- Status: Accepted
- Date: 2026-11-29

## Context

Tail had one fixed set of issue statuses for every project: `triage`, `backlog`, `todo`, `in_progress`, `in_review`, `done`, and `canceled`. Teams want their own workflow. One team needs a QA step between review and done, and another has no review step at all.

Several parts of Tail decide things from an issue's status. Sync maps it to the provider's open or closed state. Pull requests move issues forward. Triage accepts into the backlog and cancels into a closed status. The board, filters, and email name it. If each of these read a status by its name, renaming one would break sync, and an added status would mean nothing to any of them.

## Decision

Each project keeps its own statuses in `project_statuses`, with a name, a color, a position, and one of seven fixed categories: `triage`, `backlog`, `unstarted`, `started`, `review`, `completed`, and `canceled` (`STATUS_CATEGORIES` in `packages/domain/src/status.ts`). `completed` and `canceled` are closed. Code branches only on the category, never on a status name or id.

When Tail moves an issue on its own, it uses the category's default: the first status in that category by position. `toWorkflow` builds the statuses and defaults once. Every project keeps at least one status in `triage`, `backlog`, `unstarted`, `completed`, and `canceled`, so those defaults always exist. `started` and `review` may be empty, and a pull request then falls back from `review` to `started`, or makes no move.

New projects get one status per category, named like the old fixed set. Migration `0012_project_statuses_data.sql` gives every existing project the same seven statuses and maps each issue's old status to its category. Activity events store a status as an `{ id, name, category }` snapshot, so history keeps the name a status had at the time.

## Alternatives considered

- **Keep the fixed enum**: no migration, but teams can't rename a status or add a step, which is the request.
- **Free statuses with a per-status sync mapping**: each status would carry its own open or closed flag and its own pull request behavior. Every rule would need a setting on every status, and a project could set them in ways that contradict each other, such as a closed status that a ready pull request moves issues into. Fixed categories keep one rule per category in code that tests can cover in full.
- **An open or closed flag only**: enough for sync, but triage, pull requests, and the board need to know more than open and closed. Tail couldn't tell where Accept should send an issue or which status means "in review".

## Consequences

A renamed or added status keeps working with sync, pull requests, triage, and closing, with no setting to keep in step. The seven categories are part of the code: adding or removing one needs a migration and a new ADR.

Teams can't make a status that behaves differently from its category, such as a second closed category or a pull request target other than the first `review` status. Reordering a category changes its default, so it changes where Tail moves issues.

The REST API now returns an issue's `status` as an object instead of a string, and clients that compared it to `"done"` must read `status.category` instead. REST and MCP take a status by id or by name, ignoring case. The old values `triage`, `backlog`, `todo`, `done`, and `canceled` still match the default names. `in_progress` and `in_review` don't, so callers that sent them must send `In progress` and `In review`, or filter by `category`.

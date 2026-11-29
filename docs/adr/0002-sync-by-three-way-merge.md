# 0002. Two-way sync by three-way merge against a stored base

- Status: Accepted
- Date: 2026-11-29

## Context

Two-way sync with GitHub and GitLab has two classic failures: echo loops (Tail pushes a change, receives the webhook for it, and pushes again) and lost updates (both sides edit before a sync and one edit silently overwrites the other).

## Decision

Each link between a Tail issue and an external issue stores a base snapshot: the synced field values both sides last agreed on. Every sync, inbound or outbound, reads both sides and runs a pure per-field three-way merge. A field changed on one side takes that side's value; a field changed on both sides takes the value with the later `updated_at`. After a successful sync the base becomes the merged result.

## Alternatives considered

- **Ignore-next-event flags after a push**: break when webhooks arrive out of order, are retried, or are lost.
- **Last writer wins on the whole issue**: one edit to a title would revert a concurrent edit to labels.
- **One-way mirror**: does not meet the requirement.

## Consequences

The merge is a pure function that can be tested exhaustively. Jobs are idempotent because they always merge current state. A provider only has to read and write issue fields; it carries no sync logic. Field-level conflicts on the same field still resolve by timestamp, so a near-simultaneous edit on one side can lose; the issue's activity log records both values.

# 0003. Chat notifications are rendered from current state and edited in place

- Status: Accepted
- Date: 2026-11-29

## Context

Slack and Discord channels get a message when feedback arrives, and that message should show the GitHub or GitLab issue the feedback was synced to. The external issue is created by a later sync job, seconds or minutes after the Tail issue, and sometimes after a retry. Posting a second message for each step clutters the channel; tracking "what we already said" per message invites drift.

## Decision

Tail stores one `chat_messages` row per (notification channel, issue). The `notify.issue` job renders the message from the issue's current state, including its external links, then posts it if no row exists or edits the stored message if one does. Services enqueue `notify.issue` in the same transaction as the change; the sync service enqueues it when it creates an external link. Slack edits with `chat.update`; Discord edits through the webhook message endpoint.

## Alternatives considered

- **A new message per event**: noisy, and the feedback and its GitHub link end up in separate messages.
- **Thread replies for later events**: keeps history but hides the GitHub link one click away from the feedback.

## Consequences

The job is idempotent: running it twice leaves one message showing current state. Message rendering is a pure function in `packages/domain`, tested without Slack or Discord. Events that are better as a history (comments) can still be thread replies under the stored message later, without changing this model.

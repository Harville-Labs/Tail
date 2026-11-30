# 0009. Sync assignees through verified account links

- Status: Accepted
- Date: 2026-11-29
- Supersedes the AGENTS.md rule "Don't sync assignees or user identities between systems"

## Context

Teams that keep managing issues on GitHub or GitLab want to see who works on an issue on either side. Tail didn't sync assignees, because a Tail user and a GitHub or GitLab account are different identities, and guessing that `alice@example.com` is `@alice` would assign work to the wrong person or leak who is who.

GitHub issues take up to ten assignees, GitLab Premium and Ultimate several, and GitLab Free one. Tail has one assignee per issue, and that one field runs through views, filters, "My issues", inbox and email alerts, bulk edit, reports, REST, and MCP.

## Decision

Sync maps assignees only through accounts a user has proven are theirs. `account_links` holds one login per user on each GitHub or GitLab instance, with how it was verified:

- **GitHub**: the user signs in on GitHub through the instance's GitHub App (the OAuth web flow, with a ten-minute signed state naming the user and PKCE). Tail calls `GET /user` once with the user token for the account's id and login, then drops the token. It is never stored or logged.
- **GitLab**: there is no app Tail can sign in through on every GitLab instance, so Tail shows a one-time code, the user puts it in their GitLab status message, and Tail reads `GET /api/v4/users/:username/status`, which GitLab serves without authentication. Only GitLab instances a project syncs with can be linked.
- **Admin**: an instance admin may set or remove anyone's link without proof.

Tail keeps one assignee. `SyncedFields.assignees` is the provider's list of logins, lowercased and sorted. Tail's side of it, for one repository, is the Tail assignee's linked login when the repository lets that login be assigned (`canAssign`), plus the link's `unmatched_assignees`: every provider assignee that isn't the Tail assignee. After each merge, `assigneeFromRemote` maps the provider's list back: the current assignee stays while the provider names them, otherwise the first login in sorted order that is linked to a project member becomes the assignee, and every other login is kept in `unmatched_assignees` and shown read-only on the issue as "Assigned on GitHub to @login". Nothing is dropped, and the round trip gives back exactly the provider's list.

## Alternatives considered

- **Match by email or name**: no setup, but GitHub hides most emails, names collide, and a wrong match assigns work to someone else and tells them about it.
- **Store each user's provider token**: verification and assignment as the user, but Tail would hold long-lived credentials for every user, which [ADR 0007](0007-github-through-a-github-app.md) avoided for GitHub. The installation token already may assign anyone the repository allows.
- **Many assignees in Tail**: the most faithful mapping, but it changes every surface that reads the assignee, and filters, reports, and alerts would each need a rule for several. That is its own change; this one keeps Tail's model and keeps the provider's extra assignees on the link.
- **Drop provider assignees Tail can't map**: simpler, but a Tail edit would then unassign people on GitHub that Tail never knew about.

## Consequences

An issue assigned in Tail to someone without a linked account stays unassigned on the provider, and the assignee picker says so. One assigned to someone whose account the repository can't assign stays unassigned there too. A login linked later maps at the next sync of each affected issue; linking pushes them. When the Tail assignee is cleared while the provider still names a linked member, that member becomes the assignee, because Tail shows the provider's first linked assignee.

The GitHub App manifest names the callback URL `/settings/account/github/callback`; an app created before this must add it as a Callback URL on GitHub before users can link accounts. GitHub keeps at most ten assignees, and GitLab Free keeps one of those Tail sends; sync reads back what the provider kept.

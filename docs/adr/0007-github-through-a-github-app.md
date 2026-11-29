# 0007. GitHub connects through a GitHub App, not personal access tokens

- Status: Accepted
- Date: 2026-11-29

## Context

GitHub integrations authenticated with a personal access token that a maintainer created and pasted, plus a webhook they added by hand to each repository. Every issue and comment Tail wrote showed as whoever owned the token, the token expired on its owner's schedule, and each repository needed its own webhook and secret. Fine-grained tokens are scoped to one owner, so a project spanning organizations needed several.

Tail has not been released, so no instance depends on token integrations.

## Decision

Each instance has one GitHub App, registered from a manifest by an instance admin (`services.githubApp`). Projects install it on GitHub accounts and connect the repositories an installation can see. The GitHub provider authenticates with installation tokens minted from the app JWT by `@octokit/auth-app`, cached until five minutes before they expire. One app-level webhook route serves every installation and dispatches by installation and repository. Installation events pause the integrations they affect.

GitHub tokens are removed outright: `CreateIntegrationInput` takes only GitLab, a check constraint keeps tokens and per-integration webhook secrets to GitLab rows, and migration `0012_drop_github_token_integrations` (a `drizzle-kit generate --custom` migration) deletes existing GitHub integrations. Their issues stay in Tail, unlinked.

GitLab keeps access tokens. GitLab has no app equivalent that self-managed instances share, and its service accounts and project access tokens already give Tail an identity of its own.

The setup callback's `installation_id` comes through the browser, so it can be forged. Tail checks that the installation belongs to its app, and lets a project use one only when the actor is an instance admin, the project already has it, or GitHub created it after the signed install state was issued.

## Alternatives considered

- **Keep tokens beside the app**: two auth paths for one provider, and the token path keeps every problem above.
- **Verify installations with user authorization during install** (`request_oauth_on_install`): proves the installer can see the installation, but GitHub then skips the setup URL, and it adds an OAuth callback. The creation-time rule covers the case that matters, a non-admin claiming someone else's installation.
- **One app per project**: each project would repeat app creation, and GitHub limits how many apps an account owns.

## Consequences

Everything Tail writes on GitHub shows as `<slug>[bot]`, and rate limits are per installation. `ORIGIN` must be reachable from GitHub for webhooks and for the redirects back to Tail. Removing the app from Tail pauses every GitHub integration. A non-admin can't reuse an installation another project added; an instance admin connects it for them.

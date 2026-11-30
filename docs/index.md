# Tail

Tail is an open-source issue tracker you host yourself. It keeps your issues in step with GitHub and GitLab both ways, takes feedback straight from your website, and lets people file issues from Slack, Discord, or an AI assistant.

Postgres is the only thing it needs besides itself. Run it with [Docker Compose](self-hosting/compose.md) on one machine, or on Kubernetes with the [Helm chart](self-hosting/helm.md).

[Quick start](getting-started.md){ .md-button .md-button--primary }
[Source on GitHub](https://github.com/Harville-Labs/Tail){ .md-button }

## What it does

- **Issues, a board, and triage.** Issue lists with filters you can bookmark, a board with one column per status, and a triage queue for everything new. Milestones with progress, due dates, and estimates plan a release, and cycles plan the next few weeks. Reports chart cycle burndown, milestone progress, throughput, cycle time, flow, and triage. Pages update live while you have them open. [Working with issues](guide/issues.md), [milestones](guide/milestones.md), [cycles](guide/cycles.md), [reports](guide/reports.md)
- **Two-way GitHub and GitLab sync.** Titles, descriptions, open or closed state and close reason, labels, milestones, due dates, weight, issue types, assignees through [linked accounts](guide/linked-accounts.md), comments with their edits, and deletions sync both ways, where the provider has the field. Linked pull and merge requests move an issue to In review and close it when they merge. Tail catches up on its own after downtime. [GitHub](integrations/github.md), [GitLab](integrations/gitlab.md), [recovery](integrations/recovery.md)
- **Feedback from your website.** A public intake key lets a feedback form post straight into a project's triage queue. [Feedback forms](guide/feedback-forms.md)
- **Slack and Discord.** File issues with a command, and get one message per issue that updates as the issue changes, including the GitHub or GitLab link once it syncs. [Slack](integrations/slack.md), [Discord](integrations/discord.md)
- **Roles.** Owner, maintainer, member, reporter, and viewer in each project, plus instance admins. [Projects and roles](guide/projects.md)
- **Sign-in your way.** Email and password, any OpenID Connect provider, or SSO only. [Single sign-on](self-hosting/sso.md)
- **Email alerts.** Each person picks how much mail they get, immediately or as a daily digest. [Email alerts](guide/notifications.md)
- **Attachments.** Paste or drop screenshots, GIFs, videos, and files into issues and comments, stored on disk or in S3-compatible storage. [Storage](self-hosting/storage.md)
- **REST API and MCP.** Script Tail with personal API tokens, or connect an AI assistant to its MCP server. [API](api.md), [MCP](mcp.md)

## What it doesn't do

Tail has no telemetry and never calls home. It doesn't sync assignees or user accounts between systems: people sign in to Tail, and GitHub or GitLab show Tail's changes as the account whose token you gave it.

Tail is under active development and has no stable release yet.

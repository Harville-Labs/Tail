# Tail

An open-source issue tracker you host yourself.

- Two-way sync with GitHub and GitLab issues
- Project roles: owner, maintainer, member, reporter, viewer
- A REST API, and a public intake endpoint your website's feedback form can post to
- An MCP server, so coding agents can read and file issues
- File issues from Slack and Discord, and get one notification per issue that updates as it changes
- Runs with Docker Compose or a Helm chart; Postgres is the only dependency

Tail is under active development. The documentation is at **[harville-labs.github.io/Tail](https://harville-labs.github.io/Tail/)**, with a [quick start](https://harville-labs.github.io/Tail/getting-started/), user guides, and install and integration guides. The site is published with each release; its source is in [docs/](docs/).

## Self-hosting

Run Tail with [Docker Compose](docs/self-hosting/compose.md) on one host, or on Kubernetes with the [Helm chart](docs/self-hosting/helm.md), with several replicas for [high availability](docs/self-hosting/high-availability.md). Both use the image `ghcr.io/harville-labs/tail`.

## Development

You need Bun 1.4, Docker, and [xfmt](https://harville-labs.github.io/xfmt/) 0.5.1.

```sh
bun install
docker compose up -d db
bun run db:migrate
bun run dev
```

Open http://localhost:5173 and create an account. The first account on an instance becomes its admin. `scripts/check.sh` runs everything CI runs. See [Contributing](docs/contributing.md) for more, including how to preview these docs.

## License

AGPL-3.0. See [LICENSE](LICENSE).

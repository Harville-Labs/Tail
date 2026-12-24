# Contributing

Tail is a Bun workspace: a SvelteKit web app, a job worker, a pure domain package, and a server package with the database schema and services. The repository's [`AGENTS.md`](https://github.com/Harville-Labs/Tail/blob/main/AGENTS.md) lists the rules every change keeps, such as calling services for every read and write and never hand-editing migrations.

## Run it from source

You need Bun 1.4, Docker, and [xfmt](https://harville-labs.github.io/xfmt/) 0.5.1.

```sh
bun install
docker compose up -d db   # Postgres 18 on localhost:55432
bun run db:migrate
bun run dev               # web app on http://localhost:5173
bun run worker            # job worker, in a second terminal
```

Open <http://localhost:5173> and create an account. The first account becomes the instance admin.

## Check your change

```sh
xfmt .             # formats and fixes files, and prints what is left
scripts/check.sh   # what CI runs
```

`scripts/check.sh` checks formatting, lint, types, and the rules in `xfmt.toml`, and runs the tests, including database tests against a throwaway `tail_test` database. It must pass before every commit. Database tests empty every table between tests, so never point `TEST_DATABASE_URL` at data you want to keep.

## Work on these docs

The site is built with [Zensical](https://zensical.org) from `docs/` and `zensical.toml`. You need [uv](https://docs.astral.sh/uv/).

```sh
uvx zensical serve           # preview on http://localhost:8000
uvx zensical@0.1.4 build --strict  # what CI runs
```

A change to behavior, configuration, or the API updates its page here in the same pull request.

## Pull requests

Branch as `<type>/<issue>-<slug>`, write [Conventional Commits](https://www.conventionalcommits.org), and keep one logical change per pull request. Say how you tested it.

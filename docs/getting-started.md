# Quick start

This gets Tail running on your machine with Docker Compose, then walks through a first project. It takes about ten minutes. For a server, follow [Docker Compose](self-hosting/compose.md) or [Helm](self-hosting/helm.md), which cover TLS, backups, and upgrades.

You need Docker with Compose v2 and `openssl`.

## 1. Start Tail

```sh
git clone https://github.com/Harville-Labs/Tail.git
cd Tail/deploy/compose
cp .env.example .env
```

Fill in the two secrets. This writes a fresh random value for each into `.env`:

```sh
sed -i.bak \
  -e "s|^TAIL_SECRET_KEY=.*|TAIL_SECRET_KEY=$(openssl rand -base64 32)|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" \
  .env && rm .env.bak
```

Keep `.env`. `TAIL_SECRET_KEY` encrypts stored tokens and signs sessions; changing it later signs everyone out and makes saved integration tokens unreadable. `ORIGIN` is already `http://localhost:3000`, which is right for trying Tail on your own machine.

Then build and start the stack:

```sh
docker compose up -d --wait --build
```

Tail has no published release yet, so there is no image to pull. `--build` builds it from your checkout. Once a release exists, pin `TAIL_IMAGE` in `.env` to it and drop `--build`.

`--wait` returns when Postgres, the web app, and the worker are healthy and the database migration has finished.

## 2. Create the admin account

Open <http://localhost:3000> and choose **Create one** to make an account. The first account on an instance becomes its admin. Instance admins see every project and manage users from **Instance admin** in the user menu.

Anyone who can reach the page can sign up after you. To limit that, set `AUTH_ALLOWED_EMAIL_DOMAINS`, or turn passwords off and use [single sign-on](self-hosting/sso.md).

## 3. Create a project

Choose **New project**, give it a name, and check the key. The key prefixes every issue number, so issues in project `WEB` are `WEB-1`, `WEB-2`, and so on. It is 2 to 10 letters.

You are the project's owner. Invite people from **Settings → Members and roles**; [Projects and roles](guide/projects.md) explains what each role can do.

## 4. File an issue

Press ++c++ anywhere in the project, or choose **New issue**. New issues start in **Triage**. Open the **Board** to move them through Backlog, Todo, In progress, In review, and Done. [Working with issues](guide/issues.md) covers filters, the board, attachments, and keyboard shortcuts.

## 5. Connect more

Each of these is optional and independent:

- **Sync with a repository.** [GitHub](integrations/github.md) or [GitLab](integrations/gitlab.md): create a token, connect it in **Settings → Integrations**, then add the webhook.
- **Take feedback from your site.** Create an intake key and post a form to Tail: [Feedback forms](guide/feedback-forms.md).
- **Chat.** Announce and file issues in [Slack](integrations/slack.md) or [Discord](integrations/discord.md).
- **Email.** Set an SMTP server for alerts, invites, and password resets: [Email](self-hosting/email.md).
- **AI assistants.** Create an API token and point your assistant at `/mcp`: [MCP](mcp.md).

## Stop or remove it

```sh
docker compose down      # stop; your data stays in Docker volumes
docker compose down -v   # stop and delete all data
```

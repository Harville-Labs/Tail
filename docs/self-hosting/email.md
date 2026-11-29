# Email

Tail sends email when you give it an SMTP server. With email on, Tail sends:

- issue alerts, to each person at the level they choose;
- a daily digest, for people who choose one;
- a link to confirm the address on sign-up;
- password reset links;
- project invites, when someone adds an email with no account.

Without an SMTP server, Tail sends no email and the rest of Tail works as before.

## Turn it on

Set an SMTP server and the sender address on both the web app and the worker:

```sh
SMTP_URL=smtps://tail%40example.com:app-password@smtp.example.com:465
MAIL_FROM=Tail <tail@example.com>
```

`SMTP_URL` is `smtp://` (STARTTLS when the server offers it, usually port 587) or `smtps://` (TLS from the start, usually port 465). Percent-encode an `@` or `:` in the user or password. If you'd rather not put the password in a URL, use separate variables instead:

| Variable                        | Default                   | What it does                                         |
| ------------------------------- | ------------------------- | ---------------------------------------------------- |
| `SMTP_HOST`                     | unset                     | The SMTP server's host name.                         |
| `SMTP_PORT`                     | `587`, or `465` with TLS  | Its port.                                            |
| `SMTP_SECURE`                   | `true` on port 465        | `true` for TLS from the start, `false` for STARTTLS. |
| `SMTP_USER` and `SMTP_PASSWORD` | unset (no authentication) | Set both, or neither.                                |
| `MAIL_FROM`                     | required with SMTP        | The From address, like `Tail <tail@example.com>`.    |

Set `SMTP_URL` or `SMTP_HOST`, not both. Tail refuses to start with an incomplete set and names the variable to fix.

**Docker Compose.** Put the variables in `deploy/compose/.env`; `.env.example` lists them.

**Helm.** Store the SMTP URL in a Secret you manage and point the chart at it:

```sh
kubectl create secret generic tail-smtp \
  --from-literal=SMTP_URL='smtps://tail%40example.com:app-password@smtp.example.com:465'
```

```yaml
mail:
  from: "Tail <tail@example.com>"
  existingSecret: tail-smtp
  urlKey: SMTP_URL
```

The separate `SMTP_HOST` variables go through `extraEnv` and `extraEnvFrom` instead. With `networkPolicy.enabled`, allow the web and worker pods to reach your SMTP server; the chart cannot know its address.

## What changes for sign-in

With SMTP on, a new password account must confirm its email before it can sign in. The confirmation link signs the person in. Someone who signed up while email was off has an unconfirmed address, so the first time they sign in after you turn email on, Tail sends them a link and asks them to confirm. OIDC accounts are unaffected; their provider vouches for the address. The first person to sign up still becomes the instance admin once they confirm.

Without SMTP, nobody is asked to confirm, there is no password reset, and adding a member needs an account with that email first.

Password reset links work for one hour and sign the person out everywhere once used. Invite links work for 14 days. Anyone holding an invite link can use it to join, with whichever account they sign in with, so treat it like the email it came in.

## Alerts and digests

Each person chooses how much email they get. The levels, Watch and Mute, mentions, and digests are described in [Email alerts](../guide/notifications.md).

## Delivery and retries

The worker sends every email. A failed send retries 8 times, backing off from 30 seconds to an hour. An alert is recorded once per person and event, so a retried job never sends the same alert twice; a send that fails after the server accepted the message can, rarely, arrive twice. Account emails (confirmation, reset, invite) are stored in the job queue encrypted with `TAIL_SECRET_KEY`, because they carry sign-in links.

## Trying it locally

The development compose file has a Mailpit service that catches every email:

```sh
docker compose --profile mail up -d mailpit
SMTP_URL=smtp://localhost:1025 MAIL_FROM=tail@localhost bun run dev
SMTP_URL=smtp://localhost:1025 MAIL_FROM=tail@localhost bun run worker
```

Read the mail at http://localhost:8025.

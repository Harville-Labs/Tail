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

| Variable                         | Default                     | What it does                                       |
| -------------------------------- | --------------------------- | -------------------------------------------------- |
| `SMTP_HOST`                      | unset                       | The SMTP server's host name.                       |
| `SMTP_PORT`                      | `587`, or `465` with TLS    | Its port.                                          |
| `SMTP_SECURE`                    | `true` on port 465          | `true` for TLS from the start, `false` for STARTTLS. |
| `SMTP_USER` and `SMTP_PASSWORD`  | unset (no authentication)   | Set both, or neither.                              |
| `MAIL_FROM`                      | required with SMTP          | The From address, like `Tail <tail@example.com>`.  |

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

## Alerts

Each person chooses a level at **Settings → Email alerts** (`/settings/notifications`):

| Level                            | Emails about                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| Off                              | nothing                                                                                            |
| Mentions and assignments         | being `@mentioned`, or assigned an issue                                                           |
| Participating (the default)      | the above, plus issues you reported, are assigned to, commented on, or Watch                       |
| All activity in watched projects | the above, plus everything in projects you Watch                                                   |

A project can override the level, and the issue page has Watch and Mute. Mute stops alerts for that issue except mentions. Alerts are sent for new issues, comments, status changes, and assignment changes; title, label, and priority edits send nothing. Issues that sync imports from GitHub or GitLab send nothing, so connecting a repository doesn't flood anyone; later comments and status changes from sync do alert.

Mention someone with `@` and their name without spaces (`@AdaLovelace`) or their email (`@ada@example.com`). Only project members can be mentioned, and mentions in code spans and code blocks don't count. Mentions are read from new issues and comments, not from later edits.

The rules that always hold:

- Nobody gets an email about their own change.
- Only project members with a confirmed email get alerts.
- The email a feedback form reporter left is never in anyone's alert.
- Every alert has a link to the preferences page and a one-click unsubscribe link, with `List-Unsubscribe` and `List-Unsubscribe-Post` headers so mail clients can show their own Unsubscribe button. Unsubscribing turns all alerts off; the person can turn them back on in settings. The link is signed with `TAIL_SECRET_KEY` and stops working if that key changes.
- Emails have a plain-text and a simple HTML part, with no images, tracking pixels, or rewritten links.

## Digests

Someone who picks **Daily digest** gets one email a day at the hour they choose in their time zone, listing everything since the last digest. The worker checks every 15 minutes, so a digest goes out within 15 minutes of the hour, and one missed while the worker was down goes out when it comes back that day. No digest is sent on a day with nothing to report.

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

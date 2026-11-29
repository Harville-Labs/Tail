# Email alerts

Tail tells you about issues in two places:

- **The inbox**, in the app. It always uses the Participating rules: mentions, assignments, and issues you reported, commented on, or Watch. It works with or without email. See [Inbox and My issues](inbox.md).
- **Email**, when the instance has an SMTP server ([setup](../self-hosting/email.md)). You choose how much, below. Your settings save even when email is off, and take effect when it's turned on.

Both come from the same decision about who an update concerns. They differ in two ways: **All activity** also emails about projects you Watch, which the inbox leaves out, and on a muted issue an assignment still emails you but adds no inbox entry. Turning email off, or down to **Mentions and assignments**, leaves the inbox as it is.

## Choose your level

Choose a level from **Email alerts** in the user menu (`/settings/notifications`):

| Level                            | Emails about                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------- |
| Off                              | nothing                                                                      |
| Mentions and assignments         | being `@mentioned`, or assigned an issue                                     |
| Participating (the default)      | the above, plus issues you reported, are assigned to, commented on, or Watch |
| All activity in watched projects | the above, plus everything in projects you Watch                             |

A project can override the level, and the issue page has Watch and Mute. Mute stops alerts for that issue except mentions. Alerts are sent for new issues, comments, and changes to status, assignee, milestone, due date, or cycle, including Tail moving an open issue on when its cycle ends; title, label, priority, and estimate edits send nothing. Issues that sync imports from GitHub or GitLab send nothing, so connecting a repository doesn't flood anyone; later comments and status changes from sync do alert.

Mention someone with `@` and their name without spaces (`@AdaLovelace`) or their email (`@ada@example.com`). Only project members can be mentioned, and mentions in code spans and code blocks don't count. Mentions are read from new issues and comments, not from later edits.

The rules that always hold:

- Nobody gets an email about their own change.
- Only project members with a confirmed email get alerts.
- The email a feedback form reporter left is never in anyone's alert.
- Every alert has a link to the preferences page and a one-click unsubscribe link, with `List-Unsubscribe` and `List-Unsubscribe-Post` headers so mail clients can show their own Unsubscribe button. Unsubscribing turns all alerts off; the person can turn them back on in settings. The link is signed with `TAIL_SECRET_KEY` and stops working if that key changes.
- Emails have a plain-text and a simple HTML part, with no images, tracking pixels, or rewritten links.

## Daily digest

Someone who picks **Daily digest** gets one email a day at the hour they choose in their time zone, listing everything since the last digest. The worker checks every 15 minutes, so a digest goes out within 15 minutes of the hour, and one missed while the worker was down goes out when it comes back that day. No digest is sent on a day with nothing to report.

Pick the time zone from the list, which you can search by city or region. Each zone shows its current offset from UTC. Until you save one, the form suggests the zone your browser reports.

## Chat

Slack channels and Discord webhooks are set per project by maintainers, not per person. See [Slack](../integrations/slack.md) and [Discord](../integrations/discord.md).

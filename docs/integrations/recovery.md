# Fault recovery

Tail's sync is built to end in the same place however it was interrupted. Every sync job reads both sides and merges against the stored base ([ADR 0002](../adr/0002-sync-by-three-way-merge.md)), so running one twice, late, or out of order does no harm. Webhooks are the fast path. The poll is the safety net, and it works from state, not from a record of what failed, so it catches everything a lost job or webhook would have done.

## What the poll covers

`sync.poll` runs every 5 minutes per integration, and every minute while webhooks are degraded. Each run:

1. **Merges labels.** It lists the repository's labels and makes both sides match, including renames and deletions ([GitHub](github.md#labels), [GitLab](gitlab.md#labels)).
2. **Walks the provider's issues** updated since its saved cursor, oldest first, a page of 100 at a time. It saves the cursor after every page, so a walk cut short by a crash, an outage, or a rate limit resumes from the last page instead of from the start. Each page starts from the last update time on the page before, so an issue edited during the walk moves to the end rather than shifting others past a page boundary. One run walks at most 10 pages (1,000 issues) and then queues a follow-up run.
3. **Pushes what the provider is missing**, found by comparing state, up to 50 issues a run:
   - linked issues edited in Tail since their last sync,
   - linked issues with comments that have no provider copy yet, or comments edited in Tail since their last sync,
   - Tail issues chosen for this repository, when they were made or with **Also open in…**, that were never pushed. An issue unlinked because its copy was deleted is not opened there again unless someone picks the repository again.
4. **Re-reads up to 10 linked issues that have not synced for a day**, oldest first. A listing never shows a deleted issue, so this is how a deletion whose webhook was lost, or one GitLab never announces, is found.
5. **Merges linked milestones**, which also finds milestones deleted on the provider.
6. **Links recently updated pull and merge requests.**
7. **Judges webhook health** (below).

Steps 4 to 6 run once the walk has reached the newest issue, so a long catch-up does them on its last run.

**Resync now** on the integration settings runs the poll at once. **Full resync** also resets the cursor, so the walk re-reads every issue in the import scope and re-merges every linked pair. Both need `integration.manage`.

## Each kind of outage

| What went down                                                                           | What happens                                                                                                                                                                                                                                                                  | Converged within                                                                            |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| A webhook delivery was lost (Tail was down, a network error, GitHub does not retry)      | The next poll finds the change.                                                                                                                                                                                                                                               | 5 minutes; 1 minute while webhooks are degraded                                             |
| The worker was down                                                                      | Jobs wait in Postgres and run when it starts. The poll schedule resumes, and the first poll catches anything older.                                                                                                                                                           | One poll after the worker starts                                                            |
| Tail's web app was down                                                                  | Webhooks fail. Edits made in Tail during the outage could not be made, so only provider changes are behind.                                                                                                                                                                   | One poll                                                                                    |
| The provider was down or returned 5xx                                                    | Each job retries with exponential backoff: 15 seconds, doubling to at most 10 minutes, 6 retries (about 16 minutes). A job that runs out is dropped, and the poll pushes or pulls what it would have.                                                                         | One poll after the provider is back                                                         |
| The provider rate-limited Tail                                                           | The job is queued again for the time the provider gives (`Retry-After` or the reset time). Waiting spends no retries.                                                                                                                                                         | Shortly after the limit resets (at most an hour on GitHub)                                  |
| The worker died between creating an issue or comment on the provider and saving the link | Tail writes a hidden `<!-- tail:<id> -->` marker into everything it creates. Before creating an issue it looks for the marker in the provider's 50 newest issues, and when listing comments it links a marked comment instead of copying it. Either way no duplicate is made. | The job's retry or the next poll                                                            |
| A long outage left thousands of changes                                                  | The walk resumes per page and spreads itself out: follow-up runs start at once while more than half the rate budget is left, and are paced evenly until the reset below that.                                                                                                 | About 1,000 issues per poll run, within the rate budget                                     |
| An issue was deleted on the provider                                                     | Tail deletes the Tail issue and its copies in the project's other repositories, and lists it under **Deleted by sync**. See [Deletions and transfers](#deletions-and-transfers).                                                                                              | At once with its webhook (GitHub) or when Tail next reads the issue; otherwise within a day |
| An issue was transferred, moved, or made confidential                                    | A transfer to a repository the project connects moves the link there. Anything else unlinks it and records `sync.unlinked` in the issue's activity. The Tail issue stays and is not pushed again.                                                                             | At once with its webhook or the next push; otherwise within a day                           |
| The repository was deleted or the token or GitHub App lost access to it                  | Sync stops with the error and every link is kept. Fix the repository, grant the app access, or save a new GitLab token, then **Resume**.                                                                                                                                      | After Resume                                                                                |
| The GitLab token or the GitHub App installation was refused                              | Sync stops until you save a new token or press **Resume**. Saving other settings does not restart it.                                                                                                                                                                         | After a new token                                                                           |

## Deletions and transfers

Sync deletes issues, comments, labels, and milestones in both directions. A deletion can't be undone, so Tail deletes only on a positive answer from the provider.

**What never deletes anything in Tail:**

- **A refused token or app.** An `auth` error stops sync with the error on the integration.
- **A network error, a `5xx`, a rate limit, or a `403`.** The job retries, waits, or reports the error.
- **A missing repository.** Before it acts on an issue the provider no longer returns, Tail checks the repository. If the repository is gone, renamed, out of the app's or token's reach, or a GitHub repository with Issues turned off, sync stops and every link is kept.
- **A failed listing.** Labels, milestones, and comments count as deleted only when they are missing from a listing that completed. A listing that fails partway deletes nothing.
- **An answer that could mean something else.** GitHub answers `404` for an issue transferred to a repository the app can't see, so Tail unlinks the issue and keeps it. Only `410 Gone` deletes. A GitLab issue made confidential is unlinked and kept.

**An issue deleted on the provider** is deleted in Tail through the normal delete, as the integration. Its link to that repository goes first, so the deletion reaches the project's other repositories but is not sent back. GitHub announces a deletion with a webhook. GitLab doesn't, so Tail finds it the next time it reads the issue, or at the daily re-check.

**A transferred issue.** On GitHub, a transfer to a repository the project connects moves the issue's link, its comments' links, and its repository choice to that repository's integration, and records `sync.transferred`. Any other transfer, and every GitLab move, unlinks the issue and keeps it, with `sync.unlinked` in the issue's activity.

**Deleted by sync.** Each integration's settings list the last 50 things sync deleted in Tail, or could not delete on the provider, newest first: issues, labels, and milestones deleted on the provider, issues transferred to a repository the project doesn't connect, and issues the provider refused to delete. The list stays after the thing is gone. Viewing it needs `integration.manage`.

**Deletions made in Tail while sync is paused or stopped** wait. Each deletion job looks again every 15 minutes without spending a retry, so it reaches the provider within 15 minutes of **Resume**. The delete dialog says when a copy waits. Removing the integration ends its waiting deletions, since its copies are no longer Tail's.

**A provider that refuses a deletion.** GitHub may refuse to let the app delete an issue, and GitLab refuses a token without the Planner or Owner role unless the token's account wrote the issue. Tail then closes the copy, as not planned on GitHub, with one comment saying it was deleted in Tail. It remembers the refusal for that repository, and later deletions there close the copy without trying. A copy that is already gone counts as deleted.

## Rate limits

Every provider response carries rate-limit headers (`X-RateLimit-*` on GitHub, `RateLimit-*` on GitLab). Tail keeps the latest budget per token (for GitHub, per installation token) and shows it on the integration settings ("4,812 of 5,000 API requests left"). On GitHub only the `core` bucket is tracked; the webhook endpoint has its own.

Once only a tenth of the budget is left, Tail holds back further requests until the reset, so a long catch-up can never spend the last requests. Held jobs wait for the reset like a rate-limited job.

Polls use conditional requests. Tail keeps the `ETag` of each listing it reads and sends it back as `If-None-Match`. When nothing changed, GitHub answers `304 Not Modified`, which GitHub does not count against the rate limit. Because the walk's cursor rests on the newest update time it has seen, an idle repository asks the same question each poll and gets a `304`. The stored ETags and the budget live in each worker's memory. The first poll after a restart pays full price once, and with several worker replicas each one keeps its own copy. The budget still holds across replicas, because every response's headers carry GitHub's own count.

Measured against a real repository, an idle GitHub integration makes 3 requests per poll: the issue listing, the newest issue's comments, and the pull request listing. Once the ETags are stored, all three come back `304`, and GitHub's remaining count does not move. That is 36 requests an hour at 5-minute polls and 180 an hour while webhooks are degraded, none of them counted against the limit. The hourly webhook check reads the GitHub App's own webhook as the app, outside the installation's budget.

## Webhook health

The integration settings show whether webhooks are arriving:

- **Arriving**: a verified delivery came in. The page shows when.
- **No webhook has arrived yet**: none was ever seen, and the poll has found nothing it missed.
- **Not arriving**: either the poll found a change more than 2 minutes old that no webhook announced since it was made, or the provider reports a problem with the webhook pointing at Tail. For GitHub, Tail reads the app's webhook settings and reports a webhook URL that isn't Tail's or a latest delivery that failed. GitLab reports one it disabled after failed deliveries. Tail asks at most once an hour, and for GitLab only if the token may read webhooks; otherwise it relies on the first signal.

While webhooks are not arriving, the page lists the fix steps for the provider and the poll runs every minute. The next verified delivery puts it back to every 5 minutes.

## Edits a second apart

GitHub and GitLab have no conditional update, so Tail cannot write "only if nothing changed". To narrow the window, a poll re-reads an issue just before writing it, and every write is followed by a re-read. If the provider changed in between, Tail merges again from the newer copy. When both sides changed the same field, the later edit wins and the activity shows a `sync.conflict` event. An edit to the same field that lands within the round trip between Tail's re-read and its write can still be overwritten without an event. A copy of an issue older than the last one Tail synced, such as a poll page listed before Tail's own push landed, is skipped, so it can't undo a Tail edit.

## Testing it

`packages/server/src/sync/chaos/` holds a fault-injection harness. Each seed plays a random sequence of edits, comments, creates, deletions, and pull requests on both sides. Meanwhile the fake provider goes down, returns 502s, rate-limits with a retry time, and has the same issue edited just before Tail writes it. Webhooks are dropped, duplicated, and reordered, Tail's web app goes down, and the worker dies before or after writes, sometimes with pg-boss stopped and started again. Then the faults heal, the poll runs, and both sides must hold the same issues, fields, and comments with nothing duplicated. `scripts/check.sh` runs 8 seeds. For a longer run:

```sh
TEST_DATABASE_URL=postgres://tail:tail@127.0.0.1:55432/tail_test \
  bun packages/server/src/sync/chaos/run.ts --seeds 500
```

A failure prints its seed and the command that replays it with a step-by-step log (`--seed 17 --verbose`).

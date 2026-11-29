# Cycles

A cycle is a fixed run of weeks with a set of issues the team means to finish in it, like a sprint. Cycles are numbered per project: `Cycle 1`, `Cycle 2`, and so on. A cycle can also have a name, like `Cycle 12: Launch prep`.

Cycles are off until a maintainer or owner turns them on. They stay in Tail: GitHub and GitLab don't get them (see [With GitHub and GitLab](#with-github-and-gitlab)).

## Turn cycles on

Open **Settings → Cycles** and switch on **Run cycles in this project**. Then choose:

| Setting                           | What it does                                                                      | Default |
| --------------------------------- | --------------------------------------------------------------------------------- | ------- |
| **Length**                        | 1 to 4 weeks.                                                                     | 2 weeks |
| **Starts on**                     | The weekday every cycle starts on. A cycle ends the day before that weekday.      | Monday  |
| **Upcoming cycles to keep ahead** | How many cycles after the current one exist at any time, 1 to 6, so you can plan. | 2       |
| **Cooldown days between cycles**  | Days off between one cycle's end and the next one's start, 0 to 14.               | 0       |

Saving creates the current cycle and the upcoming ones at once. The first cycle starts on the most recent start weekday, so it is already running. A cooldown always ends on a start weekday, so it rounds up: with Monday starts, a 3-day cooldown leaves a week between cycles.

Changing the settings later changes only the cycles Tail creates from then on. Cycles that exist keep their dates. Turning cycles off hides them and stops the daily job for the project; turning them back on starts a new cycle from today instead of filling in the weeks that were missed.

## Which cycle is current

The current cycle is the one whose dates include today. Today means the date in UTC on the Tail server, the same as milestone and due-date checks, whatever your own time zone is. A cycle's first and last days both count.

During a cooldown no cycle is current. The **Cycles** tab says so, and the next cycle shows under Upcoming.

## Put issues in a cycle

An issue is in at most one cycle. Members and higher (anyone who can edit issues) put it in one:

- On the issue page, choose a cycle in **Cycle**, or **None** to take it out.
- On the board, open a card's menu and choose **Move to cycle**.
- Through the [API](../api.md), send `cycle` as `current`, a cycle number, or a cycle id; over [MCP](../mcp.md), as `current` or a cycle number.

Only the current cycle and upcoming ones take issues. An issue keeps the cycle it ended in when it was closed.

## The Cycles tab

**Cycles** sits next to Milestones once cycles are on. It lists the current cycle, then upcoming cycles, then past ones, newest first.

Each cycle has its own page:

- The dates, and for the current cycle how many days are left, counting today.
- **Progress**: closed issues against all of the cycle's issues, points closed against all points when any issue has an estimate, and the issues and points in each status category.
- **Issues**, grouped by status category in board order, with filters for priority, type, assignee, label, and text.
- Maintainers and owners can name or rename the cycle.

## When a cycle ends

Once a day, shortly after midnight UTC, a job ends every cycle whose last day has passed:

1. It keeps the cycle's numbers, shown under **How it ended**:
   - **Scope at start**: the issues the cycle had when it started, including ones taken out later.
   - **Added**: issues still in the cycle that joined after it started.
   - **Completed**: issues in a Completed status.
   - **Carried over**: open issues, which move on.

   Each figure has points too, when any of the issues has an estimate.

2. It moves every open issue, by its status category, to the next cycle. Completed and canceled issues stay. Each moved issue gets an activity entry from Tail, such as "Tail moved this from Cycle 3 to Cycle 4 because the cycle ended with it still open". People who follow the issue see it in their [inbox](inbox.md) and, depending on their settings, in [email](notifications.md).

The same job creates new cycles so the project always has its upcoming cycles, records each starting cycle's issues as its scope at start, and keeps the current cycle's scope and completed counts for the day, for burndown and burnup charts. Running it again changes nothing. If the server was down when a cycle ended, the job catches up the next time it runs, and a scope recorded late may include issues added on the cycle's first days.

## Filter by cycle

The issue list and the board have a **Cycle** filter: **Current cycle**, **No cycle**, or a cycle by number. **Current cycle** stays in the URL as `cycle=current`, so a saved link always shows whichever cycle is running.

## With GitHub and GitLab

Cycles are not synced. GitHub keeps iterations on GitHub Projects boards rather than on issues, and GitLab's iterations need a paid tier, so neither has a free, portable place to keep them. Changing an issue's cycle never pushes anything to a linked repository, and syncing an issue never changes its cycle.

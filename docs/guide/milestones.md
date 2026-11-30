# Milestones and planning

Three fields help a team plan a release: a milestone, a due date, and an estimate. All three are optional.

## Milestones

A milestone groups the issues that ship together, like `v1.0` or `December release`. Each project has its own milestones, and an issue is in at most one. A milestone has a title, which must be unique in the project, a description, an optional due date, and a state: open or closed.

Open **Milestones** next to Board and Triage to see them. Open milestones come first, soonest due date first, then the closed ones.

Each milestone has its own page:

- **Progress** counts closed issues against all of its issues. When any of them has an estimate, it also shows the points closed against the points in total.
- **Issues** are grouped by status category, in board order.
- A due date that has passed while the milestone is still open shows as overdue.

Maintainers and owners create, edit, close, reopen, and delete milestones. Deleting one takes it off its issues and records that on each of them; any copies on GitHub or GitLab are left alone. Members and higher put issues in a milestone from the issue page.

## Due dates

A due date is a calendar date with no time. The issue list, the board card, and the issue page show it. An open issue whose date has passed is **overdue**, shown in red. One due today or in the next three days is **due soon**, shown in amber. Closed issues are neither.

## Estimates

An estimate is a whole number of points, from 0 to 1000. The issue list, the board card, and the issue page show it as `3 pts`. Board column headers add up the estimates of the cards they show, and milestone pages add up all of their issues.

## Filtering and sorting

The issue list and board filter by milestone (or **No milestone**) and by due date: **Overdue**, **Due soon**, **Has a due date**, or **No due date**. **Sort by → Due date** puts the soonest first and undated issues last. Filters and the sort live in the URL, so a link to a filtered view keeps them.

## Closing as completed or canceled

Closing an issue records why, from its status's [category](issues.md#statuses): a status in Completed means the work was done, and one in Canceled means it was closed without doing it.

## With GitHub and GitLab

| Field        | GitHub                                    | GitLab                                       |
| ------------ | ----------------------------------------- | -------------------------------------------- |
| Milestone    | Synced, matched by title                  | Synced, matched by title                     |
| Due date     | Stays in Tail; GitHub issues have none    | Synced with the issue's due date (all tiers) |
| Estimate     | Stays in Tail; GitHub has no field        | Synced with weight (Premium and Ultimate)    |
| Close reason | Synced with `completed` and `not planned` | Not synced; GitLab has no close reason       |

A milestone that an issue uses is created in the repository when it is missing there, and in Tail when a repository's issue uses one Tail doesn't have. After that, the milestone's title, description, due date, and open or closed state sync both ways. Deleting a milestone deletes its copies, and a milestone deleted on GitHub or GitLab is deleted in Tail and taken off its issues. When a project has several repositories, each has its own copy of the milestone, all linked to the one in Tail. Details are in [GitHub](../integrations/github.md#milestones-due-dates-and-close-reasons) and [GitLab](../integrations/gitlab.md#milestones-due-dates-and-weight).

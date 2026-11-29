# Reports

Reports show how a project is moving: how a cycle went, whether a milestone is on track, how fast work gets done, and how much feedback is waiting. Anyone who can read a project's issues can read its reports. Agents read the same numbers through the [REST API](../api.md#reports) and the [MCP](../mcp.md) `get_report` tool.

Open the **Reports** tab on a project. It lists every report with a one-line summary of where things stand. Pick one to see its charts.

## Reading a chart

Every chart has a title, axis labels with units, and a legend when it shows more than one series.

- **Tooltip.** Point at the chart to read the values at that date or week. With the keyboard, Tab to the chart, then use the arrow keys, Home, and End to move between points. Screen readers announce each point's values.
- **Show as table.** Shows the chart's numbers as a table, with the unit in each column heading.
- **Download CSV.** Saves the same table as a CSV file.

When a chart has nothing to show, it says what to do instead, such as turning on cycles or picking a longer range.

## Ranges and filters

Above the charts are the range and the filters. They are part of the page's address, so a link you share shows the same report.

- **From** and **To** set the range. Without them a report covers the current week and the 11 before it. A range can be up to 366 days.
- **Label**, **Type**, and **Assignee** narrow a report to matching issues. They match an issue's labels, type, and assignee as they are now, not as they were on each day.

Burndown has no filters, because it comes from the cycle's daily counts. Milestone progress has no range, because it runs from the milestone's creation to its due date.

All dates are UTC calendar dates, the same as cycles and due dates. Weeks start on Monday.

## How Tail works out the numbers

Tail rebuilds each issue's history from its activity. Every status change records the status's category at the time, so renaming or adding statuses doesn't change past reports. Status changes from before projects had their own statuses are read by their old names: Todo counts as Unstarted, In progress as Started, In review as Review, and Done as Completed.

- **Completed** means the issue is in a Completed status now. Its completion time is when it last entered one, so an issue that was reopened and finished again counts once, when it was finished the second time. Canceled issues are never completed.
- **Started** is the first time the issue entered a Started status, or a Review status if it skipped Started.

## Cycle burndown

For the running cycle, or any cycle you pick. Tail's daily job records each cycle's scope and completed work every day it runs (see [Cycles](cycles.md)), and the chart plots those days. For the running cycle, today counts the issues in it now, so work you plan or finish shows up at once. Other days the job didn't record are gaps.

- **Burndown** shows remaining work (scope minus completed) and an **ideal** line that falls evenly from the scope on the first recorded day to zero on the cycle's last day. Remaining above the ideal line means the cycle is behind an even pace.
- **Burnup** shows scope and completed work. A rising scope line means work was added during the cycle.
- **Issues** or **Points** switches between counting issues and adding up their estimates. Points need at least one estimated issue.

The summary says how the cycle ended, or for the running cycle how many days are left, with the median cycle time of its completed issues.

## Milestone progress

For the open milestone due soonest, or any milestone you pick. It shows the milestone's issues (**Scope**) and how many of them were **Closed** at the end of each day, from the day the milestone was created to today. When the due date is later than today, the chart runs to it and marks it.

Closed counts Completed and Canceled issues, the same as the milestone's progress bar. Scope follows issues as they join and leave the milestone. Switch to **Points** to add up estimates instead.

## Throughput

Issues completed each week, stacked by type: bug, feature, task, and feedback. A steady height means a steady pace.

## Cycle time and lead time

- **Cycle time** runs from when work started to when the issue was completed. Completed issues that never entered a Started or Review status have no cycle time.
- **Lead time** runs from when the issue was created to when it was completed.

Both count issues completed in the range, in days. The **distribution** chart shows how many issues took under a day, 1 to 2 days, 2 to 3, 3 to 5, 5 to 8, 8 to 13, 13 to 21, 21 to 34, and 34 or more. The **by week** chart shows the median and the 85th percentile of the issues completed each week. The 85th percentile is the time 85% of issues finished within, which makes a fair promise for new work. Percentiles interpolate between the two nearest issues, as spreadsheets' PERCENTILE.INC does.

## Cumulative flow

Issues in each status category at the end of every day, stacked with Completed at the bottom and Triage on top. A band that grows wider shows work piling up in that category. A Completed band that rises steadily while the others keep their width shows work flowing through.

## Intake and triage

- **Feedback received per week** counts issues filed through a [feedback form](feedback-forms.md).
- **Median wait in triage per week** is how long issues sat in a Triage status before someone moved them on, counted in the week they left. Every issue counts, not only feedback, and an issue that went back to triage counts each stay.
- **Waiting in triage now** counts the issues in a Triage status today.

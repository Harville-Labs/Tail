<script lang="ts">
import type { Report } from "@tail/server";
import { type ChartState, LineChart } from "layerchart";
import { KeyboardTooltip } from "#lib/chart-keys.svelte.ts";
import { reportTables } from "#lib/report-table.ts";
import {
  csvFilename,
  dayDate,
  formatDay,
  type ReportQuery,
  reportSearch,
  spacedTicks,
  wholeTicks,
} from "#lib/reports.ts";
import ReportChart from "./ReportChart.svelte";
import Segmented from "./Segmented.svelte";

let { report, search }: { report: Report<"milestone">; search: ReportQuery } = $props();

const data = $derived(report.days.map((d) => ({ ...d, date: dayDate(d.date) })));
const table = $derived(reportTables(report)[0] ?? { title: "", columns: [], rows: [] });
const due = $derived(report.milestone.dueDate);
const series = [
  { key: "scope", label: "Scope", color: "var(--color-chart-2)" },
  { key: "done", label: "Closed", color: "var(--color-chart-1)" },
];
let context = $state<ChartState>();
const keys = new KeyboardTooltip(
  () => context,
  () => data,
);
</script>

<ReportChart
  id="milestone"
  title="Progress on {report.milestone.title}"
  description={due
    ? `From ${formatDay(report.milestone.createdOn)}, when it was created, to its due date, ${formatDay(due)}.`
    : `From ${formatDay(report.milestone.createdOn)}, when it was created. It has no due date.`}
  {table}
  filename={csvFilename(report.project, "milestone", `${report.milestone.title} progress`)}
  legend={[
    { label: "Scope", color: "var(--color-chart-2)", mark: "line" },
    { label: "Closed", color: "var(--color-chart-1)", mark: "line" },
    ...(due
      ? [{ label: "Due date", color: "var(--color-foreground-muted)", mark: "dashed" as const }]
      : []),
  ]}
  {keys}
  empty={report.unit === "points" && !report.pointsAvailable
    ? {
        title: "No estimates in this milestone",
        description: "Give its issues an estimate to see points, or switch to issues.",
      }
    : data.every((d) => !d.scope)
    ? {
        title: "No issues in this milestone",
        description: "Add issues to the milestone from their pages or the board.",
      }
    : null}
>
  {#snippet toolbar()}
    <Segmented
      label="Count"
      options={[
        {
          label: "Issues",
          href: reportSearch(search, { unit: null }) || "?",
          active: report.unit === "issues",
        },
        {
          label: "Points",
          href: reportSearch(search, { unit: "points" }),
          active: report.unit === "points",
        },
      ]}
    />
  {/snippet}
  <LineChart
    {data}
    x="date"
    {series}
    bind:context
    legend={false}
    padding={{ top: 8, right: 16, bottom: 40, left: 48 }}
    annotations={due
      ? [{
          type: "line",
          x: dayDate(due),
          label: `Due ${formatDay(due)}`,
          labelPlacement: "top-left",
          props: {
            line: { class: "stroke-foreground-muted [stroke-dasharray:4_4]" },
            label: { class: "fill-foreground-muted text-xs" },
          },
        }]
      : []}
    props={{
      xAxis: { label: "Date", format: formatDay, ticks: spacedTicks(data.map((d) => d.date)) },
      yAxis: {
        label: report.unit === "points" ? "Points" : "Issues",
        ticks: wholeTicks,
        format: "integer",
      },
      spline: { strokeWidth: 2 },
      tooltip: { header: { format: formatDay }, hideTotal: true },
    }}
  />
</ReportChart>

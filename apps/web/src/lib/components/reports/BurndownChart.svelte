<script lang="ts">
import { cycleLabel } from "@tail/domain";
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
import ReportChart, { type LegendItem } from "./ReportChart.svelte";
import Segmented from "./Segmented.svelte";

let { report, search }: { report: Report<"burndown">; search: ReportQuery } = $props();

const burnup = $derived(search.get("view") === "burnup");
const unit = $derived(report.unit === "points" ? "Points" : "Issues");
const data = $derived(report.days.map((d) => ({ ...d, date: dayDate(d.date) })));
const table = $derived(reportTables(report)[0] ?? { title: "", columns: [], rows: [] });
const legend: LegendItem[] = $derived(
  burnup
    ? [
        { label: "Scope", color: "var(--color-chart-2)", mark: "line" },
        { label: "Completed", color: "var(--color-chart-1)", mark: "line" },
      ]
    : [
        { label: "Remaining", color: "var(--color-chart-1)", mark: "line" },
        { label: "Ideal", color: "var(--color-foreground-muted)", mark: "dashed" },
      ],
);
const series = $derived(
  burnup
    ? [
        { key: "scope", label: "Scope", color: "var(--color-chart-2)" },
        { key: "completed", label: "Completed", color: "var(--color-chart-1)" },
      ]
    : [
        { key: "remaining", label: "Remaining", color: "var(--color-chart-1)" },
        {
          key: "ideal",
          label: "Ideal",
          color: "var(--color-foreground-muted)",
          props: { class: "[stroke-dasharray:4_4]", strokeWidth: 1.5 },
        },
      ],
);
const recorded = $derived(report.days.some((d) => d.scope !== null));
let context = $state<ChartState>();
const keys = new KeyboardTooltip(
  () => context,
  () => data,
);
</script>

<ReportChart
  id="burndown"
  title={burnup
    ? `Burnup for ${cycleLabel(report.cycle)}`
    : `Burndown for ${cycleLabel(report.cycle)}`}
  description="{formatDay(report.cycle.startDate)} to {formatDay(
    report.cycle.endDate,
  )}. The daily job records one point each day."
  {table}
  filename={csvFilename(report.project, "burndown", table.title)}
  {legend}
  {keys}
  empty={report.unit === "points" && !report.pointsAvailable
    ? {
        title: "No estimates in this cycle",
        description: "Give issues an estimate to see points, or switch to issues.",
      }
    : recorded
    ? null
    : {
        title: "Nothing recorded yet",
        description:
          report.cycle.state === "upcoming"
            ? `This cycle starts on ${formatDay(report.cycle.startDate)}.`
            : "The daily job records the cycle’s scope each day. Check back tomorrow.",
      }}
>
  {#snippet toolbar()}
    <div class="flex flex-wrap gap-2">
      <Segmented
        label="Chart"
        options={[
          { label: "Burndown", href: reportSearch(search, { view: null }) || "?", active: !burnup },
          { label: "Burnup", href: reportSearch(search, { view: "burnup" }), active: burnup },
        ]}
      />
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
    </div>
  {/snippet}
  <LineChart
    {data}
    x="date"
    {series}
    bind:context
    legend={false}
    padding={{ top: 8, right: 16, bottom: 40, left: 48 }}
    props={{
      xAxis: { label: "Date", format: formatDay, ticks: spacedTicks(data.map((d) => d.date)) },
      yAxis: { label: unit, ticks: wholeTicks, format: "integer" },
      spline: { strokeWidth: 2 },
      tooltip: { header: { format: formatDay }, hideTotal: true },
    }}
  />
</ReportChart>

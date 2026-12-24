<script lang="ts">
import type { Report } from "@tail/server";
import { BarChart, type ChartState, LineChart } from "layerchart";
import { KeyboardTooltip } from "#lib/chart-keys.svelte.ts";
import { reportTables } from "#lib/report-table.ts";
import {
  csvFilename,
  dayDate,
  formatDay,
  formatDays,
  type ReportQuery,
  reportSearch,
  spacedTicks,
  wholeTicks,
} from "#lib/reports.ts";
import ReportChart from "./ReportChart.svelte";
import Segmented from "./Segmented.svelte";
import StatTiles from "./StatTiles.svelte";

let { report, search }: { report: Report<"cycle-time">; search: ReportQuery } = $props();

const lead = $derived(search.get("view") === "lead");
const stats = $derived(lead ? report.lead : report.cycle);
const name = $derived(lead ? "Lead time" : "Cycle time");
const tables = $derived(reportTables(report));
const blank = { title: "", columns: [], rows: [] };
const histogram = $derived(stats.histogram);
const weeks = $derived(stats.weeks.map((w) => ({ ...w, date: dayDate(w.week) })));
const empty = $derived(
  stats.count === 0
    ? {
        title: `No ${name.toLowerCase()} in this range`,
        description: lead
          ? "No issues were completed in this range. Pick a longer range, or clear the filters."
          : "Cycle time starts when an issue enters a Started or Review status. Completed issues in this range never did.",
      }
    : null,
);
let barContext = $state<ChartState>();
let lineContext = $state<ChartState>();
const barKeys = new KeyboardTooltip(
  () => barContext,
  () => histogram,
);
const lineKeys = new KeyboardTooltip(
  () => lineContext,
  () => weeks,
);
</script>

<div class="flex flex-col gap-4">
  <div class="flex flex-wrap items-center gap-3">
    <Segmented
      label="Measure"
      options={[
        { label: "Cycle time", href: reportSearch(search, { view: null }) || "?", active: !lead },
        { label: "Lead time", href: reportSearch(search, { view: "lead" }), active: lead },
      ]}
    />
    <p class="text-sm text-foreground-muted">
      {lead
        ? "Lead time runs from when an issue was created to when it was completed."
        : "Cycle time runs from when work first started (a Started or Review status) to when the issue was completed."}
    </p>
  </div>
  <StatTiles
    tiles={[
      { label: "Completed issues", value: String(stats.count) },
      { label: `Median ${name.toLowerCase()}`, value: formatDays(stats.median) },
      { label: "85th percentile", value: formatDays(stats.p85) },
    ]}
  />
  <div class="grid gap-4 xl:grid-cols-2">
    <ReportChart
      id="distribution"
      title="{name} distribution"
      description="How many completed issues took each length of time."
      table={tables[0] ?? blank}
      filename={csvFilename(report.project, "cycle-time", "distribution")}
      keys={barKeys}
      {empty}
    >
      <BarChart
        data={histogram}
        x="bucket"
        y="count"
        bind:context={barContext}
        legend={false}
        bandPadding={0.25}
        padding={{ top: 8, right: 16, bottom: 56, left: 48 }}
        series={[{ key: "count", label: "Issues", color: "var(--color-chart-1)" }]}
        props={{
          xAxis: { label: "Days", tickLabelProps: { rotate: -30, textAnchor: "end" } },
          yAxis: { label: "Issues", ticks: wholeTicks, format: "integer" },
          bars: { radius: 2, strokeWidth: 0 },
        }}
      />
    </ReportChart>
    <ReportChart
      id="weekly"
      title="{name} by week"
      description="The median and 85th percentile of the issues completed each week. Weeks with none are gaps."
      table={tables[1] ?? blank}
      filename={csvFilename(report.project, "cycle-time", "by week")}
      legend={[
        { label: "Median", color: "var(--color-chart-1)", mark: "line" },
        { label: "85th percentile", color: "var(--color-chart-2)", mark: "line" },
      ]}
      keys={lineKeys}
      {empty}
    >
      <LineChart
        data={weeks}
        x="date"
        bind:context={lineContext}
        legend={false}
        points
        padding={{ top: 8, right: 16, bottom: 40, left: 48 }}
        series={[
          { key: "median", label: "Median", color: "var(--color-chart-1)" },
          { key: "p85", label: "85th percentile", color: "var(--color-chart-2)" },
        ]}
        props={{
          xAxis: {
            label: "Week of",
            format: formatDay,
            ticks: spacedTicks(weeks.map((d) => d.date)),
          },
          yAxis: { label: "Days" },
          spline: { strokeWidth: 2 },
          tooltip: { header: { format: (d: Date) => `Week of ${formatDay(d)}` }, hideTotal: true },
        }}
      />
    </ReportChart>
  </div>
</div>

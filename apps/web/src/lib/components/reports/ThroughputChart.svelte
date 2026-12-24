<script lang="ts">
import { ISSUE_TYPES, TYPE_LABELS } from "@tail/domain";
import type { Report } from "@tail/server";
import { BarChart, type ChartState } from "layerchart";
import { KeyboardTooltip } from "#lib/chart-keys.svelte.ts";
import { reportTables } from "#lib/report-table.ts";
import { csvFilename, formatDay, spacedTicks, wholeTicks } from "#lib/reports.ts";
import ReportChart from "./ReportChart.svelte";

let { report }: { report: Report<"throughput"> } = $props();

/** Each type keeps its color whatever the filters leave. */
const COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
];
const series = ISSUE_TYPES.map((type, i) => ({
  key: type,
  label: TYPE_LABELS[type],
  color: COLORS[i] ?? "",
}));
const data = $derived(report.weeks.map((w) => ({ ...w, label: formatDay(w.week) })));
const table = $derived(reportTables(report)[0] ?? { title: "", columns: [], rows: [] });
let context = $state<ChartState>();
const keys = new KeyboardTooltip(
  () => context,
  () => data,
);
</script>

<ReportChart
  id="throughput"
  title="Issues completed per week"
  description="Issues that moved into a Completed status and stayed there, by the week they did."
  {table}
  filename={csvFilename(report.project, "throughput", table.title)}
  legend={series.map((s) => ({ label: s.label, color: s.color, mark: "block" as const }))}
  {keys}
  empty={data.every((w) => w.total === 0)
    ? {
        title: "No issues completed in this range",
        description: "Pick a longer range, or clear the filters.",
      }
    : null}
>
  <BarChart
    {data}
    x="label"
    {series}
    seriesLayout="stack"
    bind:context
    legend={false}
    bandPadding={0.3}
    padding={{ top: 8, right: 16, bottom: 40, left: 48 }}
    props={{
      xAxis: {
        label: "Week of",
        ticks: spacedTicks(
          data.map((d) => d.label),
          6,
        ),
      },
      yAxis: { label: "Issues", ticks: wholeTicks, format: "integer" },
      bars: { radius: 2, strokeWidth: 2, class: "stroke-card" },
    }}
  />
</ReportChart>

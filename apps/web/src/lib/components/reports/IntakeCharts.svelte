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
  spacedTicks,
  wholeTicks,
} from "#lib/reports.ts";
import ReportChart from "./ReportChart.svelte";
import StatTiles from "./StatTiles.svelte";

let { report }: { report: Report<"intake"> } = $props();

const table = $derived(reportTables(report)[0] ?? { title: "", columns: [], rows: [] });
const received = $derived(report.weeks.map((w) => ({ ...w, label: formatDay(w.week) })));
const waits = $derived(report.weeks.map((w) => ({ ...w, date: dayDate(w.week) })));
let barContext = $state<ChartState>();
let lineContext = $state<ChartState>();
const barKeys = new KeyboardTooltip(
  () => barContext,
  () => received,
);
const lineKeys = new KeyboardTooltip(
  () => lineContext,
  () => waits,
);
</script>

<div class="flex flex-col gap-4">
  <StatTiles
    tiles={[
      { label: "Waiting in triage now", value: String(report.waitingNow) },
      { label: "Median wait in triage", value: formatDays(report.medianWaitDays) },
      {
        label: "Feedback received",
        value: String(report.weeks.reduce((sum, w) => sum + w.received, 0)),
      },
    ]}
  />
  <div class="grid gap-4 xl:grid-cols-2">
    <ReportChart
      id="received"
      title="Feedback received per week"
      description="Issues filed through a feedback form’s intake key."
      {table}
      filename={csvFilename(report.project, "intake", "feedback received")}
      keys={barKeys}
      empty={received.every((w) => w.received === 0)
        ? {
            title: "No feedback in this range",
            description:
              "Add a feedback form in Settings → Intake keys to collect it, or pick a longer range.",
          }
        : null}
    >
      <BarChart
        data={received}
        x="label"
        y="received"
        bind:context={barContext}
        legend={false}
        bandPadding={0.3}
        padding={{ top: 8, right: 16, bottom: 40, left: 48 }}
        series={[{ key: "received", label: "Feedback", color: "var(--color-chart-1)" }]}
        props={{
          xAxis: {
            label: "Week of",
            ticks: spacedTicks(
              received.map((d) => d.label),
              6,
            ),
          },
          yAxis: { label: "Issues", ticks: wholeTicks, format: "integer" },
          bars: { radius: 2, strokeWidth: 0 },
        }}
      />
    </ReportChart>
    <ReportChart
      id="triage-wait"
      title="Median wait in triage per week"
      description="How long issues sat in a Triage status before someone moved them on, by the week they left."
      {table}
      filename={csvFilename(report.project, "intake", "triage wait")}
      keys={lineKeys}
      empty={waits.every((w) => w.medianWaitDays === null)
        ? {
            title: "No issue left triage in this range",
            description: "Accept or close issues from the Triage tab, or pick a longer range.",
          }
        : null}
    >
      <LineChart
        data={waits}
        x="date"
        bind:context={lineContext}
        legend={false}
        points
        padding={{ top: 8, right: 16, bottom: 40, left: 48 }}
        series={[{
          key: "medianWaitDays",
          label: "Median wait (days)",
          color: "var(--color-chart-1)",
        }]}
        props={{
          xAxis: {
            label: "Week of",
            format: formatDay,
            ticks: spacedTicks(waits.map((d) => d.date)),
          },
          yAxis: { label: "Days" },
          spline: { strokeWidth: 2 },
          tooltip: { header: { format: (d: Date) => `Week of ${formatDay(d)}` }, hideTotal: true },
        }}
      />
    </ReportChart>
  </div>
</div>

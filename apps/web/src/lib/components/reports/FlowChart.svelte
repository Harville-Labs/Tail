<script lang="ts">
import { CATEGORY_LABELS, type StatusCategory } from '@tail/domain';
import type { Report } from '@tail/server';
import { AreaChart, type ChartState } from 'layerchart';
import { KeyboardTooltip } from '#lib/chart-keys.svelte.ts';
import { reportTables } from '#lib/report-table.ts';
import { csvFilename, dayDate, formatDay, spacedTicks, wholeTicks } from '#lib/reports.ts';
import ReportChart from './ReportChart.svelte';

let { report }: { report: Report<'flow'> } = $props();

/**
 * Closed work at the base of the stack, triage on top. Colors follow the chart slots in order,
 * so every pair of neighboring bands passed the color-blind separation check.
 */
const BANDS: [StatusCategory, string][] = [
  ['completed', 'var(--color-chart-1)'],
  ['canceled', 'var(--color-chart-2)'],
  ['review', 'var(--color-chart-3)'],
  ['started', 'var(--color-chart-4)'],
  ['unstarted', 'var(--color-chart-5)'],
  ['backlog', 'var(--color-chart-6)'],
  ['triage', 'var(--color-chart-7)'],
];
const series = BANDS.map(([key, color]) => ({ key, label: CATEGORY_LABELS[key], color }));
const data = $derived(report.days.map((d) => ({ ...d, date: dayDate(d.date) })));
const table = $derived(reportTables(report)[0] ?? { title: '', columns: [], rows: [] });
let context = $state<ChartState>();
const keys = new KeyboardTooltip(
  () => context,
  () => data,
);
</script>

<ReportChart
  id="flow"
  title="Issues per status category"
  description="Each band is the number of issues in that category at the end of the day. A widening band is work piling up there."
  {table}
  filename={csvFilename(report.project, 'flow', table.title)}
  legend={series.map((s) => ({ label: s.label, color: s.color, mark: 'block' as const }))}
  {keys}
  empty={data.every((d) => BANDS.every(([key]) => d[key] === 0))
    ? { title: 'No issues in this range', description: 'Pick a later range, or clear the filters.' }
    : null}
>
  <AreaChart
    {data}
    x="date"
    {series}
    seriesLayout="stack"
    bind:context
    legend={false}
    padding={{ top: 8, right: 16, bottom: 40, left: 48 }}
    props={{
      xAxis: { label: 'Date', format: formatDay, ticks: spacedTicks(data.map((d) => d.date)) },
      yAxis: { label: 'Issues', ticks: wholeTicks, format: 'integer' },
      area: { fillOpacity: 0.85, line: { strokeWidth: 1, class: 'stroke-card' } },
      tooltip: { header: { format: formatDay } },
    }}
  />
</ReportChart>

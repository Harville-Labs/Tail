<script lang="ts">
import ArrowLeft from "@lucide/svelte/icons/arrow-left";
import { REPORT_TITLES } from "@tail/domain";
import EmptyState from "#lib/components/EmptyState.svelte";
import BurndownChart from "#lib/components/reports/BurndownChart.svelte";
import DurationCharts from "#lib/components/reports/DurationCharts.svelte";
import FlowChart from "#lib/components/reports/FlowChart.svelte";
import IntakeCharts from "#lib/components/reports/IntakeCharts.svelte";
import MilestoneChart from "#lib/components/reports/MilestoneChart.svelte";
import ReportFilters from "#lib/components/reports/ReportFilters.svelte";
import ThroughputChart from "#lib/components/reports/ThroughputChart.svelte";
import { REPORT_DESCRIPTIONS } from "#lib/reports.ts";
import { page } from "$app/state";
import type { PageData } from "./$types";

let { data }: { data: PageData } = $props();
const base = $derived(`/projects/${data.project.key}/reports`);
const search = $derived(page.url.searchParams);
const report = $derived(data.report);
const title = $derived(REPORT_TITLES[data.name]);
const range = $derived(report && "range" in report ? report.range : null);
const started = $derived(data.cycles.filter((c) => c.state !== "upcoming"));
const problemTitle = $derived(
  data.name === "burndown"
    ? "No cycle to chart"
    : data.name === "milestone"
    ? "No milestone to chart"
    : "This report can’t be shown",
);
</script>

<svelte:head><title>{title} · Reports · {data.project.name} · Tail</title></svelte:head>

<a
  href={base}
  class="mb-4 inline-flex items-center gap-1 text-foreground-muted hover:text-foreground"
>
  <ArrowLeft size={14} aria-hidden="true" /> Reports
</a>

<div class="flex flex-col gap-6">
  <header class="flex flex-col gap-1">
    <h1 class="text-title font-semibold">{title}</h1>
    <p class="text-foreground-muted">{REPORT_DESCRIPTIONS[data.name]}</p>
  </header>

  <ReportFilters
    name={data.name}
    {search}
    {range}
    labels={data.labels}
    members={data.members}
    cycles={started}
    milestones={data.milestones}
  />

  {#if report}
    <p class="max-w-3xl" data-report-summary>{report.summary}</p>
    {#if report.report === "burndown"}
      <BurndownChart {report} {search} />
    {:else if report.report === "milestone"}
      <MilestoneChart {report} {search} />
    {:else if report.report === "throughput"}
      <ThroughputChart {report} />
    {:else if report.report === "cycle-time"}
      <DurationCharts {report} {search} />
    {:else if report.report === "flow"}
      <FlowChart {report} />
    {:else}
      <IntakeCharts {report} />
    {/if}
  {:else}
    <div
      class="overflow-hidden rounded-[var(--radius-lg)] bg-card shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
    >
      <EmptyState
        title={problemTitle}
        description={data.name === "burndown" && !data.cycleSettings.enabled
          ? "Turn on cycles in Settings → Cycles to see burndown."
          : (data.problem ?? "")}
      />
    </div>
  {/if}
</div>

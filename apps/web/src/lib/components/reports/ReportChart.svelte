<script lang="ts">
import Download from "@lucide/svelte/icons/download";
import Table from "@lucide/svelte/icons/table-2";
import { Button } from "@sivir-ui/svelte";
import type { Snippet } from "svelte";
import type { KeyboardTooltip } from "#lib/chart-keys.svelte.ts";
import EmptyState from "#lib/components/EmptyState.svelte";
import { type ReportTable, toCsv } from "#lib/report-table.ts";

export type LegendItem = { label: string; color: string; mark: "line" | "dashed" | "block" };

let {
  id,
  title,
  description,
  table,
  filename,
  legend = [],
  empty = null,
  keys,
  toolbar,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  /** The chart's data as rows, in the same order as the points `keys` steps through. */
  table: ReportTable;
  filename: string;
  legend?: LegendItem[];
  /** Shown instead of the chart when there is nothing to plot. */
  empty?: { title: string; description: string } | null;
  keys: KeyboardTooltip;
  toolbar?: Snippet;
  children: Snippet;
} = $props();

let showTable = $state(false);
const focused = $derived(table.rows[keys.index ?? table.rows.length - 1]);
const readout = $derived(
  focused ? table.columns.map((column, i) => `${column}: ${focused[i] ?? "none"}`).join(", ") : "",
);

function download() {
  const url = URL.createObjectURL(new Blob([toCsv(table)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
</script>

<section
  aria-labelledby="{id}-title"
  class="flex min-w-0 flex-col gap-4 rounded-[var(--radius-lg)] bg-card p-4 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
>
  <header class="flex flex-wrap items-start gap-3">
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <h2 id="{id}-title" class="font-medium">{title}</h2>
      {#if description}<p class="text-sm text-foreground-muted">{description}</p>{/if}
    </div>
    {@render toolbar?.()}
  </header>

  {#if empty}
    <EmptyState title={empty.title} description={empty.description} />
  {:else}
    {#if legend.length > 1}
      <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground-muted" aria-label="Legend">
        {#each legend as item (item.label)}
          <li class="flex items-center gap-2">
            {#if item.mark === "block"}
              <span class="size-3 rounded-sm" style:background-color={item.color} aria-hidden="true"
              ></span>
            {:else}
              <svg width="16" height="4" aria-hidden="true">
                <line
                  x1="1"
                  y1="2"
                  x2="15"
                  y2="2"
                  style:stroke={item.color}
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-dasharray={item.mark === "dashed" ? "3 3" : undefined}
                />
              </svg>
            {/if}
            {item.label}
          </li>
        {/each}
      </ul>
    {/if}

    <div
      class="report-chart h-64 rounded-md sm:h-72"
      role="slider"
      tabindex="0"
      aria-label="{title}, point by point"
      aria-valuemin={0}
      aria-valuemax={Math.max(0, table.rows.length - 1)}
      aria-valuenow={keys.index ?? Math.max(0, table.rows.length - 1)}
      aria-valuetext={readout}
      onfocus={keys.focus}
      onblur={keys.blur}
      onkeydown={keys.keydown}
    >
      {@render children()}
    </div>

    <div class="flex flex-wrap gap-2">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={showTable}
        aria-controls="{id}-table"
        onclick={() => (showTable = !showTable)}
      >
        <Table aria-hidden="true" />{showTable ? "Hide table" : "Show as table"}
      </Button>
      <Button variant="ghost" size="sm" onclick={download}>
        <Download aria-hidden="true" />Download CSV
      </Button>
    </div>

    <div id="{id}-table" hidden={!showTable} class="overflow-x-auto">
      <table class="w-full text-sm tabular-nums">
        <caption class="sr-only">{title}</caption>
        <thead>
          <tr class="border-b border-border text-left text-foreground-muted">
            {#each table.columns as column, i (column)}
              <th scope="col" class="px-2 py-1.5 font-medium {i > 0 ? 'text-right' : ''}">
                {column}
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each table.rows as row, r (r)}
            <tr class="border-b border-border last:border-0">
              {#each row as cell, i (i)}
                {#if i === 0}
                  <th scope="row" class="px-2 py-1.5 text-left font-normal whitespace-nowrap">
                    {cell}
                  </th>
                {:else}
                  <td class="px-2 py-1.5 text-right">{cell ?? "–"}</td>
                {/if}
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

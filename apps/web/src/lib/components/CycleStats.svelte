<script lang="ts">
import { type CycleStats, formatPoints } from "@tail/domain";

let { stats }: { stats: CycleStats } = $props();

const tiles = $derived([
  { key: "scope", label: "Scope at start", tally: stats.scopeAtStart },
  { key: "added", label: "Added", tally: stats.added },
  { key: "completed", label: "Completed", tally: stats.completed },
  { key: "carried", label: "Carried over", tally: stats.carriedOver },
]);
</script>

<dl class="grid grid-cols-2 gap-3 sm:grid-cols-4">
  {#each tiles as tile (tile.key)}
    <div
      class="flex flex-col gap-1 rounded-[var(--radius-lg)] bg-card px-4 py-3 shadow-[inset_0_0_0_var(--border-size)_var(--color-border)]"
      data-stat={tile.key}
    >
      <dt class="text-foreground-muted">{tile.label}</dt>
      <dd class="flex items-baseline gap-2 tabular-nums">
        <span class="text-header font-semibold">{tile.tally.issues}</span>
        <span class="text-foreground-muted">{tile.tally.issues === 1 ? "issue" : "issues"}</span>
        {#if tile.tally.points !== null}
          <span class="ml-auto text-foreground-muted">{formatPoints(tile.tally.points)}</span>
        {/if}
      </dd>
    </div>
  {/each}
</dl>
